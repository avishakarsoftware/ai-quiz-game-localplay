-- PREPARED, UNAPPLIED: LocalPlay-owned objects only; separate deployment approval required.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
-- Owner-bound deleted-content metadata for Revelry reconciliation.
-- Additive; apply ONLY the selected environment after the resource-clock migration.
-- No historical ownership inference/backfill, and no personal wallet retention.
ALTER TABLE public.games_gamma_integration_content_tombstones
  ADD COLUMN IF NOT EXISTS external_owner_scope TEXT;

CREATE OR REPLACE FUNCTION public.games_gamma_record_content_deletion_clock()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_now BIGINT := floor(extract(epoch FROM clock_timestamp()) * 1000000)::BIGINT;
  v_clock BIGINT;
  v_owner TEXT;
  v_scope TEXT;
BEGIN
  v_clock:=greatest(v_now,COALESCE(OLD.integration_updated_at_us,0)+1);
  IF v_clock>v_now+300000000 THEN RAISE EXCEPTION 'integration_clock_ahead'; END IF;
  IF TG_ARGV[0]='quiz' THEN v_owner:=OLD.owner_wallet_id;
  ELSIF TG_ARGV[0]='game' THEN v_owner:=OLD.wallet_id;
  ELSE RAISE EXCEPTION 'Invalid integration content type'; END IF;
  -- This is an opaque external-party ownership key, never an individual wallet.
  IF v_owner LIKE 'revelry:party:%' AND length(v_owner)>14 THEN v_scope:=v_owner; END IF;
  INSERT INTO public.games_gamma_integration_content_tombstones AS tombstone
    (content_type,content_id,occurred_at_us,external_owner_scope)
    VALUES(TG_ARGV[0],OLD.id,v_clock,v_scope)
    ON CONFLICT(content_type,content_id) DO UPDATE
      SET occurred_at_us=greatest(EXCLUDED.occurred_at_us,tombstone.occurred_at_us+1),
          external_owner_scope=EXCLUDED.external_owner_scope;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.games_gamma_record_content_deletion_clock()
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
