BEGIN;

CREATE TABLE IF NOT EXISTS public.device_fault_events (
    id BIGSERIAL PRIMARY KEY,

    station SMALLINT NOT NULL
        CHECK (station IN (0, 2, 3, 5)),

    fault_code TEXT NOT NULL,

    severity TEXT NOT NULL
        CHECK (severity IN ('warning', 'critical')),

    message TEXT NOT NULL,

    recommended_action TEXT,

    first_detected_at TIMESTAMPTZ NOT NULL
        DEFAULT NOW(),

    last_detected_at TIMESTAMPTZ NOT NULL
        DEFAULT NOW(),

    resolved_at TIMESTAMPTZ,

    details JSONB NOT NULL DEFAULT '{}'::jsonb,

    CHECK (
        last_detected_at >= first_detected_at
    ),

    CHECK (
        resolved_at IS NULL OR
        resolved_at >= last_detected_at
    )
);

-- Prevent duplicate unresolved faults.
CREATE UNIQUE INDEX IF NOT EXISTS
    device_fault_events_active_unique
ON public.device_fault_events (
    station,
    fault_code
)
WHERE resolved_at IS NULL;

-- Support recent fault history queries.
CREATE INDEX IF NOT EXISTS
    device_fault_events_recent_idx
ON public.device_fault_events (
    first_detected_at DESC
);

-- Support station-specific troubleshooting.
CREATE INDEX IF NOT EXISTS
    device_fault_events_station_idx
ON public.device_fault_events (
    station,
    first_detected_at DESC
);

-- Grant only required application permissions.
GRANT SELECT, INSERT, UPDATE
ON public.device_fault_events
TO rollflow_app;

GRANT USAGE, SELECT
ON SEQUENCE public.device_fault_events_id_seq
TO rollflow_app;

REVOKE DELETE
ON public.device_fault_events
FROM rollflow_app;

COMMIT;
