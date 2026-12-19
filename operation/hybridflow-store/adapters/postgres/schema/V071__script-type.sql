ALTER TABLE flow_node ADD COLUMN script_type text NOT NULL DEFAULT '';

-- Backfilling the default interpreter must preserve card revisions and edit history.
ALTER TABLE flow_node DISABLE TRIGGER flow_node_touch;
ALTER TABLE flow_node DISABLE TRIGGER flow_node_change;
UPDATE flow_node SET script_type = 'system' WHERE type = 'system-script';
ALTER TABLE flow_node ENABLE TRIGGER flow_node_change;
ALTER TABLE flow_node ENABLE TRIGGER flow_node_touch;

ALTER TABLE flow_node ADD CONSTRAINT flow_node_script_type CHECK (
    (type = 'system-script' AND script_type IN ('system', 'python', 'nodejs')) OR
    (type <> 'system-script' AND script_type = '')
);
