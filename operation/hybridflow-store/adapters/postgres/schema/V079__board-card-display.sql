ALTER TABLE board
    ADD COLUMN show_statuses boolean NOT NULL DEFAULT true,
    ADD COLUMN show_agents boolean NOT NULL DEFAULT true;
