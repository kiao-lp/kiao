-- Validate membership again at commit when a workflow and its members change boards together.
ALTER TABLE workflow ADD UNIQUE (id, board_id);
ALTER TABLE flow_node ADD CONSTRAINT flow_node_workflow_board_fk
    FOREIGN KEY (workflow_id, board_id) REFERENCES workflow (id, board_id)
    DEFERRABLE INITIALLY DEFERRED;

-- A transfer wakes watchers of both boards, even when no remaining source node changed.
CREATE OR REPLACE FUNCTION record_workflow_change() RETURNS trigger AS $$
DECLARE new_seq bigint;
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.board_id <> NEW.board_id THEN
        INSERT INTO change_event(scope, kind, actor) VALUES ('workflow', 'deleted', kiao_actor())
        RETURNING seq INTO new_seq;
        INSERT INTO workflow_change_event(seq, board_id, workflow_id) VALUES (new_seq, OLD.board_id, OLD.id);
        PERFORM announce(new_seq);
    END IF;
    INSERT INTO change_event(scope, kind, actor, revision)
    VALUES ('workflow', change_kind(TG_OP), kiao_actor(),
            CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW.revision END)
    RETURNING seq INTO new_seq;
    INSERT INTO workflow_change_event(seq, board_id, workflow_id)
    VALUES (new_seq, coalesce(NEW.board_id, OLD.board_id), coalesce(NEW.id, OLD.id));
    PERFORM announce(new_seq);
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION record_flow_node_change() RETURNS trigger AS $$
DECLARE new_seq bigint;
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.board_id <> NEW.board_id THEN
        INSERT INTO change_event(scope, kind, actor) VALUES ('flowNode', 'deleted', kiao_actor())
        RETURNING seq INTO new_seq;
        INSERT INTO flow_node_change_event(seq, board_id, flow_node_id) VALUES (new_seq, OLD.board_id, OLD.id);
        PERFORM announce(new_seq);
    END IF;
    INSERT INTO change_event(scope, kind, actor, revision)
    VALUES ('flowNode', change_kind(TG_OP), kiao_actor(),
            CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW.revision END)
    RETURNING seq INTO new_seq;
    INSERT INTO flow_node_change_event(seq, board_id, flow_node_id)
    VALUES (new_seq, coalesce(NEW.board_id, OLD.board_id), coalesce(NEW.id, OLD.id));
    PERFORM announce(new_seq);
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
