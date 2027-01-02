-- Keep stored legacy expressions valid until their cards are edited.
CREATE OR REPLACE FUNCTION flow_node_has_context_reference(field_text text)
    RETURNS boolean LANGUAGE sql IMMUTABLE STRICT
    RETURN field_text ~ '\{\{\s*(?:(?:input|workflow|currentWokflow|currentWorkflow)(?:\.[^{}\s]+)?|role\.[A-Za-z0-9_-]+)\s*\}\}';
