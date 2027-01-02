-- Keep the V084 column readable during a rolling upgrade.
ALTER TABLE flow_node DROP CONSTRAINT flow_node_kiao_ready_runner,
    ADD CONSTRAINT flow_node_automatic_runner CHECK (
        kiao_ready_runner IS NULL OR
        (type IN ('kiao-ready', 'start', 'scheduler', 'system-script') AND kiao_ready_runner <> '')
    );
