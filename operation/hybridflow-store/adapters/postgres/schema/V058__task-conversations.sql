CREATE TABLE task_conversation (
    flow_node_id uuid NOT NULL REFERENCES task(flow_node_id) ON DELETE CASCADE,
    conversation_id text NOT NULL CHECK (conversation_id <> ''),
    is_primary boolean NOT NULL DEFAULT false,
    PRIMARY KEY (flow_node_id, conversation_id)
);

CREATE UNIQUE INDEX task_conversation_primary_idx ON task_conversation (flow_node_id) WHERE is_primary;
CREATE INDEX task_conversation_id_idx ON task_conversation (conversation_id);

INSERT INTO task_conversation (flow_node_id, conversation_id, is_primary)
SELECT flow_node_id, conversation_id, true FROM task WHERE conversation_id <> '';

ALTER TABLE task DROP COLUMN conversation_id;
