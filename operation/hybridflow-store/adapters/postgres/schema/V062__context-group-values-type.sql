ALTER TABLE board ADD COLUMN values_type text NOT NULL DEFAULT '';
ALTER TABLE workflow ADD COLUMN values_type text NOT NULL DEFAULT '';

CREATE INDEX board_values_type ON board (values_type) WHERE values_type <> '';
CREATE INDEX workflow_values_type ON workflow (values_type) WHERE values_type <> '';

COMMENT ON COLUMN board.values_type IS 'Schema value id for the board values. Missing references remain visible.';
COMMENT ON COLUMN workflow.values_type IS 'Schema value id for the workflow values. Missing references remain visible.';
