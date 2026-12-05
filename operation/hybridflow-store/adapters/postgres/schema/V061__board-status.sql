ALTER TABLE board ADD COLUMN status text NOT NULL DEFAULT 'ready'
    CHECK (status IN ('draft', 'ready', 'todo', 'blocked', 'running', 'waiting-refresh',
                      'interrupted', 'done', 'error'));
