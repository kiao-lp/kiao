ALTER TABLE flow_node
    DROP CONSTRAINT flow_node_type_check,
    ADD CONSTRAINT flow_node_type_check
        CHECK (type IN ('ai', 'human', 'hybrid', 'system-script', 'start', 'shutdown', 'scheduler',
                        'harness-usage', 'bitbucket-pr-status', 'bitbucket-commit-status', 'gateway',
                        'exclusive-gateway', 'limiter', 'note', 'value', 'role'));
