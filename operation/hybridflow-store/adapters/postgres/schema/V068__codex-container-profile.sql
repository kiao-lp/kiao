-- V067 let PostgreSQL name the check that refers to both type and container_profile.
DO $$
DECLARE previous_check name;
BEGIN
    SELECT c.conname INTO STRICT previous_check
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
     WHERE c.conrelid = 'flow_node'::regclass AND c.contype = 'c' AND a.attname = 'container_profile';
    EXECUTE format('ALTER TABLE flow_node DROP CONSTRAINT %I', previous_check);
END $$;

ALTER TABLE flow_node ADD CONSTRAINT flow_node_container_profile_check
    CHECK (container_profile = '' OR (type IN ('ai', 'system-script') AND container_profile ~ '^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$'));
