ALTER TABLE flow_node
    DROP CONSTRAINT flow_node_type_check,
    ADD CONSTRAINT flow_node_type_check
        CHECK (type IN ('ai', 'human', 'hybrid', 'system-script', 'start', 'kiao-ready', 'end', 'shutdown', 'scheduler',
                        'harness-usage', 'gateway', 'exclusive-gateway', 'limiter', 'note', 'value', 'role')),
    ADD COLUMN kiao_ready_enabled boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT flow_node_kiao_ready_enabled CHECK (type = 'kiao-ready' OR NOT kiao_ready_enabled);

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
    IF node.type IN ('start', 'kiao-ready', 'note', 'value', 'role') AND incoming > 0 THEN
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
