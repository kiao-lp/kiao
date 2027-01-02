ALTER TABLE flow_node ADD COLUMN audit_log text NOT NULL DEFAULT '';

CREATE FUNCTION record_flow_node_status_change() RETURNS trigger AS $$
BEGIN
    NEW.audit_log := concat_ws(E'\n',
        to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
            || ' ' || OLD.status || ' → ' || NEW.status,
        nullif(OLD.audit_log, ''));
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER flow_node_status_audit BEFORE UPDATE ON flow_node
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION record_flow_node_status_change();
