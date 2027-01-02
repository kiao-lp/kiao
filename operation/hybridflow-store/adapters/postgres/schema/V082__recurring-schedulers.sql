ALTER TABLE flow_node
    DROP CONSTRAINT flow_node_scheduled_at_check,
    ADD CONSTRAINT flow_node_scheduled_at_check CHECK (
        scheduled_at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'
        OR flow_node_has_context_reference(scheduled_at)
        OR scheduled_at ~ '^(daily|weekly (Mon|Tue|Wed|Thu|Fri|Sat|Sun)|monthly ([1-9]|[12][0-9]|3[01])) ([01][0-9]|2[0-3]):[0-5][0-9]$'
    );
