ALTER TABLE flow_node ADD COLUMN script_environment jsonb NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(script_environment) = 'object'
        AND (type = 'system-script' OR script_environment = '{}'));
