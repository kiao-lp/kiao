ALTER TABLE board ADD COLUMN link_style text NOT NULL DEFAULT 'curves'
    CHECK (link_style IN ('curves', 'lanes', 'straight'));
