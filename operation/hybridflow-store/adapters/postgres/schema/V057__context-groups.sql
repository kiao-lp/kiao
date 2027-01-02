ALTER TABLE workflow RENAME COLUMN workflow_folder TO context_folder;

ALTER TABLE board
    ADD COLUMN runtime_values jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(runtime_values) = 'object'),
    ADD COLUMN context_folder text NOT NULL DEFAULT '',
    ADD COLUMN files text[] NOT NULL DEFAULT '{}';

-- Keep stored legacy expressions valid until their cards are edited.
CREATE OR REPLACE FUNCTION flow_node_has_context_reference(field_text text)
    RETURNS boolean LANGUAGE sql IMMUTABLE STRICT
    RETURN field_text ~ '\{\{\s*(?:(?:input|board|workflow|context|currentWokflow|currentWorkflow)(?:\.[^{}\s]+)?|boardFolder|workflowFolder|role\.[A-Za-z0-9_-]+)\s*\}\}';
