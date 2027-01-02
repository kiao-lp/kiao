LOCK TABLE flow_node IN ACCESS EXCLUSIVE MODE;
SELECT set_config('kiao.actor', 'migration', true);

-- Removing the passes-left branch must leave the passes-exhausted branch unused.
DELETE FROM flow_node_successor AS exhausted
USING flow_node_successor AS allowed, flow_node AS limiter, flow_node AS retired
WHERE exhausted.flow_node_id = allowed.flow_node_id
  AND exhausted.ordinal = 1 AND allowed.ordinal = 0
  AND limiter.id = allowed.flow_node_id AND limiter.type = 'limiter'
  AND retired.id = allowed.successor_id
  AND retired.type IN ('bitbucket-pr-status', 'bitbucket-commit-status');

DELETE FROM flow_node WHERE type IN ('bitbucket-pr-status', 'bitbucket-commit-status');
SET CONSTRAINTS ALL IMMEDIATE;

ALTER TABLE flow_node
    DROP COLUMN pull_request_id,
    DROP COLUMN pull_request_status,
    DROP COLUMN commit_id,
    DROP COLUMN commit_status,
    DROP CONSTRAINT flow_node_type_check,
    ADD CONSTRAINT flow_node_type_check
        CHECK (type IN ('ai', 'human', 'hybrid', 'system-script', 'start', 'shutdown', 'scheduler',
                        'harness-usage', 'gateway', 'exclusive-gateway', 'limiter', 'note', 'value', 'role'));
