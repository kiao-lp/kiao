ALTER TABLE flow_node ADD COLUMN card_tests jsonb NOT NULL DEFAULT '[]';

CREATE TABLE card_test_attempt (
    flow_node_id uuid NOT NULL REFERENCES flow_node(id) ON DELETE CASCADE,
    test_id text NOT NULL,
    attempt_id text NOT NULL,
    expires_at timestamptz,
    evidence jsonb NOT NULL,
    PRIMARY KEY (flow_node_id, test_id)
);

CREATE FUNCTION prune_card_test_attempts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM card_test_attempt
    WHERE flow_node_id = NEW.id
      AND NOT (NEW.card_tests @> jsonb_build_array(jsonb_build_object('id', test_id)));
    RETURN NEW;
END;
$$;

CREATE TRIGGER flow_node_prune_card_test_attempts AFTER UPDATE OF card_tests ON flow_node
    FOR EACH ROW WHEN (OLD.card_tests IS DISTINCT FROM NEW.card_tests)
    EXECUTE FUNCTION prune_card_test_attempts();
