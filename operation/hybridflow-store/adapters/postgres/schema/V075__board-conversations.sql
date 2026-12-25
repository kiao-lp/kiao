ALTER TABLE board ADD COLUMN ai_defaults jsonb NOT NULL DEFAULT '{}';

CREATE TABLE board_conversation (
    board_id uuid NOT NULL REFERENCES board(id) ON DELETE CASCADE,
    conversation_id text NOT NULL CHECK (conversation_id <> ''),
    is_primary boolean NOT NULL DEFAULT false,
    PRIMARY KEY (board_id, conversation_id)
);

CREATE UNIQUE INDEX board_conversation_primary_idx ON board_conversation (board_id) WHERE is_primary;
CREATE INDEX board_conversation_id_idx ON board_conversation (conversation_id);
