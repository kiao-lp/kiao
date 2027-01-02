CREATE TABLE card_test_campaign (
    flow_node_id uuid NOT NULL REFERENCES flow_node(id) ON DELETE CASCADE,
    id text NOT NULL,
    cursor bigint GENERATED ALWAYS AS IDENTITY,
    started_at timestamptz NOT NULL,
    expires_at timestamptz,
    quick_test_id text,
    plan jsonb NOT NULL,
    PRIMARY KEY (flow_node_id, id)
);

CREATE INDEX card_test_campaign_history ON card_test_campaign (flow_node_id, cursor DESC);
CREATE INDEX card_test_campaign_active ON card_test_campaign (flow_node_id) WHERE expires_at IS NOT NULL;

INSERT INTO card_test_campaign (flow_node_id, id, started_at, expires_at, quick_test_id, plan)
SELECT a.flow_node_id, a.attempt_id, COALESCE((a.evidence->>'startedAt')::timestamptz, now()), a.expires_at, a.test_id,
       jsonb_build_object(
           'cardRevision', COALESCE(a.evidence->'cardRevision', '0'::jsonb),
           'repetitions', 1,
           'tests', jsonb_build_array(jsonb_build_object(
               'id', a.test_id, 'name', COALESCE(a.evidence#>>'{definition,name}', a.test_id))),
           'variants', '[{"id":"card","label":"Card configuration"}]'::jsonb)
FROM card_test_attempt a;

ALTER TABLE card_test_attempt
    DROP CONSTRAINT card_test_attempt_pkey,
    ADD PRIMARY KEY (flow_node_id, attempt_id),
    ADD COLUMN campaign_id text;

UPDATE card_test_attempt SET campaign_id = attempt_id;
ALTER TABLE card_test_attempt
    ALTER COLUMN campaign_id SET NOT NULL,
    ADD FOREIGN KEY (flow_node_id, campaign_id) REFERENCES card_test_campaign(flow_node_id, id) ON DELETE CASCADE;

CREATE INDEX card_test_attempt_campaign ON card_test_attempt (flow_node_id, campaign_id);
CREATE INDEX card_test_campaign_quick_history ON card_test_campaign (flow_node_id, quick_test_id, cursor DESC)
    WHERE quick_test_id IS NOT NULL;

CREATE OR REPLACE FUNCTION prune_card_test_attempts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM card_test_campaign
    WHERE flow_node_id = NEW.id AND quick_test_id IS NOT NULL
      AND NOT (NEW.card_tests @> jsonb_build_array(jsonb_build_object('id', quick_test_id)));
    RETURN NEW;
END;
$$;
