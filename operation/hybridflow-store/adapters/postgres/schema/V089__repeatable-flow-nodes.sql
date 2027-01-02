ALTER TABLE flow_node
    ADD COLUMN repeatable boolean NOT NULL DEFAULT false,
    ADD COLUMN execution_chat text NOT NULL DEFAULT '';

-- Normalize existing rows without recording a play or an edit.
ALTER TABLE flow_node DISABLE TRIGGER flow_node_touch;
ALTER TABLE flow_node DISABLE TRIGGER flow_node_change;
ALTER TABLE flow_node DISABLE TRIGGER flow_node_status_audit;

-- Older completions can lack a sequence number. Preserve them as successful inputs.
UPDATE flow_node
SET repeatable = true,
    completion = CASE WHEN status = 'done' THEN
        CASE WHEN completion > 0 THEN completion ELSE nextval('flow_node_completion') END
        ELSE 0 END,
    status = CASE WHEN status IN ('running', 'error') THEN status ELSE 'ready' END
WHERE type IN ('start', 'kiao-ready', 'end', 'shutdown', 'scheduler', 'harness-usage',
               'gateway', 'exclusive-gateway', 'limiter', 'call');

UPDATE flow_node SET status = 'ready'
WHERE (type = 'ai' AND status = 'todo')
   OR (type IN ('human', 'hybrid') AND status IN ('waiting-refresh', 'interrupted'))
   OR (type = 'system-script' AND status IN ('todo', 'waiting-refresh', 'blocked'))
   OR (type IN ('note', 'value', 'role') AND status <> 'ready');

ALTER TABLE flow_node ENABLE TRIGGER flow_node_status_audit;
ALTER TABLE flow_node ENABLE TRIGGER flow_node_change;
ALTER TABLE flow_node ENABLE TRIGGER flow_node_touch;

CREATE OR REPLACE FUNCTION record_flow_node_completion() RETURNS trigger AS $$
BEGIN
    IF NEW.completion IS DISTINCT FROM OLD.completion THEN
        RETURN NEW;
    END IF;
    -- Only the status trigger records a Done transition.
    IF NEW.status = 'done' AND TG_NARGS = 0 THEN
        NEW.completion := nextval('flow_node_completion');
    ELSIF NEW.status = 'ready' AND (OLD.repeatable OR NEW.repeatable)
          AND (OLD.status, OLD.repeatable, OLD.type) IS DISTINCT FROM (NEW.status, NEW.repeatable, NEW.type) THEN
        NEW.completion := 0;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER flow_node_completion_on_retype BEFORE UPDATE OF repeatable, type ON flow_node
    FOR EACH ROW EXECUTE FUNCTION record_flow_node_completion('configuration');
