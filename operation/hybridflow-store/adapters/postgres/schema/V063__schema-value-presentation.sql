ALTER TABLE flow_node ADD COLUMN ui_schema jsonb
    CHECK (ui_schema IS NULL OR
           (type = 'value' AND value_type = 'json-schema' AND jsonb_typeof(ui_schema) = 'object'));
