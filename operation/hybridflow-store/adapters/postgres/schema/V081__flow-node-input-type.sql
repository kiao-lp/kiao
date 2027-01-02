ALTER TABLE flow_node ADD COLUMN input_type text NOT NULL DEFAULT '';
CREATE INDEX flow_node_input_type ON flow_node (input_type) WHERE input_type <> '';

COMMENT ON COLUMN flow_node.input_type IS 'Expected input schema value ID from any board. Empty means untyped.';
COMMENT ON COLUMN flow_node.output_type IS 'Declared output schema value ID from any board. Empty means untyped.';
