ALTER TABLE flow_node ADD COLUMN container_profile text NOT NULL DEFAULT ''
    CHECK (container_profile = '' OR (type = 'system-script' AND container_profile ~ '^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$'));
