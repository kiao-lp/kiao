-- Keep archived links for recovery. Only links between two active nodes count.
-- The second limiter branch is an exit. It needs the first branch to keep its position.
CREATE VIEW live_flow_node_successor AS
    SELECT s.* FROM flow_node_successor s
    JOIN flow_node source ON source.id = s.flow_node_id
    JOIN flow_node target ON target.id = s.successor_id
    WHERE NOT source.archived AND NOT target.archived
      AND (source.type <> 'limiter' OR NOT (
          SELECT first_target.archived FROM flow_node_successor branch
          JOIN flow_node first_target ON first_target.id = branch.successor_id
          WHERE branch.flow_node_id = s.flow_node_id ORDER BY branch.ordinal LIMIT 1
      ));

CREATE OR REPLACE FUNCTION check_flow_node_connections(node_id uuid) RETURNS void AS $$
DECLARE
    node flow_node;
    outgoing integer;
    incoming integer;
BEGIN
    SELECT * INTO node FROM flow_node WHERE id = node_id;
    IF NOT FOUND THEN RETURN; END IF;
    IF EXISTS (
        SELECT 1 FROM flow_node_successor s
        JOIN flow_node target ON target.id = s.successor_id
        WHERE s.flow_node_id = node_id
          AND (target.board_id <> node.board_id OR target.id = node_id)
    ) THEN
        RAISE EXCEPTION 'card "%" must name a different card of the same board', node.title
            USING ERRCODE = '23514', CONSTRAINT = 'flow_node_connection_target';
    END IF;
    IF node.archived THEN RETURN; END IF;
    SELECT count(*) INTO outgoing FROM live_flow_node_successor WHERE flow_node_id = node_id;
    SELECT count(*) INTO incoming FROM live_flow_node_successor WHERE successor_id = node_id;
    IF node.type IN ('start', 'note', 'value', 'role') AND incoming > 0 THEN
        RAISE EXCEPTION 'card "%" cannot have a predecessor', node.title
            USING ERRCODE = '23514', CONSTRAINT = 'flow_node_connection_cardinality';
    END IF;
    IF (node.type IN ('end', 'shutdown', 'note', 'value', 'role') AND outgoing > 0)
       OR (node.type NOT IN ('gateway', 'exclusive-gateway', 'limiter') AND outgoing > 1)
       OR (node.type = 'limiter' AND outgoing > 2)
       OR (node.type NOT IN ('gateway', 'exclusive-gateway') AND incoming > 1) THEN
        RAISE EXCEPTION 'card "%" has connections its type does not allow; use a gateway to join or split branches', node.title
            USING ERRCODE = '23514', CONSTRAINT = 'flow_node_connection_cardinality';
    END IF;
END;
$$ LANGUAGE plpgsql;

-- Restoration can reactivate edges without writing the successor table.
CREATE TRIGGER flow_node_archive_connection_lock BEFORE UPDATE OF archived ON flow_node
    FOR EACH ROW WHEN (OLD.archived IS DISTINCT FROM NEW.archived)
    EXECUTE FUNCTION lock_flow_node_connections();

CREATE FUNCTION validate_restored_flow_node() RETURNS trigger AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM flow_node WHERE id = NEW.id AND NOT archived) THEN
        PERFORM check_flow_node_connections(NEW.id);
        PERFORM check_flow_node_connections(successor_id)
            FROM live_flow_node_successor WHERE flow_node_id = NEW.id;
        PERFORM check_flow_node_connections(flow_node_id)
            FROM live_flow_node_successor WHERE successor_id = NEW.id;
        -- Restoring a limiter's first branch can also reactivate its exit.
        PERFORM check_flow_node_connections(other.successor_id)
            FROM live_flow_node_successor branch
            JOIN flow_node source ON source.id = branch.flow_node_id AND source.type = 'limiter'
            JOIN live_flow_node_successor other ON other.flow_node_id = source.id
            WHERE branch.successor_id = NEW.id AND other.successor_id <> NEW.id;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER flow_node_restored_connections AFTER UPDATE OF archived ON flow_node
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.archived AND NOT NEW.archived)
    EXECUTE FUNCTION validate_restored_flow_node();

-- Deleting the archived first target must never reactivate the exit as a first branch.
CREATE OR REPLACE FUNCTION record_deleted_successor() RETURNS trigger AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM flow_node WHERE id = OLD.successor_id) THEN
        IF EXISTS (SELECT 1 FROM flow_node WHERE id = OLD.flow_node_id AND type = 'limiter') THEN
            DELETE FROM flow_node_successor
                WHERE flow_node_id = OLD.flow_node_id AND ordinal > OLD.ordinal;
        END IF;
        UPDATE flow_node SET title = title WHERE id = OLD.flow_node_id;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
