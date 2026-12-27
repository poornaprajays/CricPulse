-- Krikbuzz Live schema (compatible with string match IDs including 'demo')
-- Safe to run idempotently on PostgreSQL 14+.

CREATE TABLE IF NOT EXISTS kb_users (
    id TEXT PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name VARCHAR(120) NOT NULL,
    role VARCHAR(16) NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS kb_matches (
    id TEXT PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    team_a VARCHAR(100) NOT NULL,
    team_b VARCHAR(100) NOT NULL,
    total_overs INT NOT NULL DEFAULT 20,
    status VARCHAR(20) NOT NULL DEFAULT 'LIVE' CHECK (status IN ('LIVE', 'COMPLETED')),
    current_innings INT NOT NULL DEFAULT 1,
    batting_team VARCHAR(100) NOT NULL,
    bowling_team VARCHAR(100) NOT NULL,
    target INT,
    runs INT NOT NULL DEFAULT 0,
    wickets INT NOT NULL DEFAULT 0,
    legal_balls INT NOT NULL DEFAULT 0,
    last_seq INT NOT NULL DEFAULT 0,
    innings_1_runs INT NOT NULL DEFAULT 0,
    innings_1_wickets INT NOT NULL DEFAULT 0,
    innings_1_legal_balls INT NOT NULL DEFAULT 0,
    innings_1_summary JSONB,
    innings_2_summary JSONB,
    sim_state JSONB,
    cycle INT NOT NULL DEFAULT 1,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS kb_balls (
    match_id TEXT NOT NULL REFERENCES kb_matches(id) ON DELETE CASCADE,
    seq INT NOT NULL,
    cycle INT NOT NULL DEFAULT 1,
    innings INT NOT NULL,
    over_num INT NOT NULL,
    ball_in_over INT NOT NULL,
    batter VARCHAR(100) NOT NULL,
    non_striker VARCHAR(100) NOT NULL,
    bowler VARCHAR(100) NOT NULL,
    runs_batter INT NOT NULL DEFAULT 0,
    runs_extra INT NOT NULL DEFAULT 0,
    extra_type VARCHAR(16),
    is_legal BOOLEAN NOT NULL DEFAULT TRUE,
    is_wicket BOOLEAN NOT NULL DEFAULT FALSE,
    wicket_type VARCHAR(32),
    fielder VARCHAR(100),
    commentary TEXT,
    total_runs INT NOT NULL,
    total_wickets INT NOT NULL,
    legal_balls INT NOT NULL,
    overs VARCHAR(16) NOT NULL,
    run_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (match_id, seq)
);

ALTER TABLE kb_balls ADD COLUMN IF NOT EXISTS cycle INT NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_kb_balls_match_innings_over
    ON kb_balls (match_id, cycle, innings, over_num);

CREATE TABLE IF NOT EXISTS kb_predictions (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES kb_matches(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES kb_users(id) ON DELETE CASCADE,
    user_name VARCHAR(120) NOT NULL,
    cycle INT NOT NULL DEFAULT 1,
    innings INT NOT NULL,
    over_num INT NOT NULL,
    bucket VARCHAR(10) NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
    actual_runs INT,
    points INT NOT NULL DEFAULT 0,
    scored BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (match_id, user_id, cycle, innings, over_num)
);

ALTER TABLE kb_predictions ADD COLUMN IF NOT EXISTS cycle INT NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_kb_predictions_match_lookup
    ON kb_predictions (match_id, cycle, innings, over_num, scored);

CREATE TABLE IF NOT EXISTS kb_chat_messages (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES kb_matches(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES kb_users(id) ON DELETE CASCADE,
    user_name VARCHAR(120) NOT NULL,
    text TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_kb_chat_match_created
    ON kb_chat_messages (match_id, created_at DESC);

CREATE TABLE IF NOT EXISTS kb_push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    match_id TEXT NOT NULL REFERENCES kb_matches(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    keys_json JSONB NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
