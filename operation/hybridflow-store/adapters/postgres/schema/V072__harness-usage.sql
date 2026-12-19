ALTER TABLE flow_node
    DROP CONSTRAINT flow_node_type_check,
    ADD CONSTRAINT flow_node_type_check
        CHECK (type IN ('ai', 'human', 'system-script', 'start', 'shutdown', 'scheduler', 'harness-usage',
                        'bitbucket-pr-status', 'bitbucket-commit-status', 'gateway', 'exclusive-gateway',
                        'limiter', 'note', 'value', 'role')),
    ADD COLUMN harness_usage jsonb,
    ADD CONSTRAINT flow_node_harness_usage CHECK (
        harness_usage IS NULL OR (type = 'harness-usage' AND jsonb_typeof(harness_usage) = 'object')
    );
