ALTER TABLE flow_node
    DROP CONSTRAINT flow_node_type_check,
    ADD CONSTRAINT flow_node_type_check
        CHECK (type IN ('ai', 'human', 'hybrid', 'call', 'system-script', 'start', 'kiao-ready', 'end', 'shutdown',
                        'scheduler', 'harness-usage', 'gateway', 'exclusive-gateway', 'limiter', 'note', 'value', 'role')),
    ADD COLUMN call_options jsonb,
    ADD CONSTRAINT flow_node_call_options CHECK (
        call_options IS NULL OR (type = 'call' AND jsonb_typeof(call_options) = 'object')
    );
