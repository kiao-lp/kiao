ALTER TABLE flow_node ADD COLUMN working_folder text NOT NULL DEFAULT ''
    CHECK (working_folder = '' OR type = 'system-script');
