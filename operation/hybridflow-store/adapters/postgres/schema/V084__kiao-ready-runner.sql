-- As for task.runner, removing a runner must not broaden execution to all workers.
ALTER TABLE flow_node
    ADD COLUMN kiao_ready_runner text,
    ADD CONSTRAINT flow_node_kiao_ready_runner CHECK (
        kiao_ready_runner IS NULL OR (type = 'kiao-ready' AND kiao_ready_runner <> '')
    );
