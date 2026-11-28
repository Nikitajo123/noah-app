-- workDate becomes a calendar day ("Datum dela").
-- Old values are UTC timestamps; keep the day as seen in Ljubljana.
ALTER TABLE "WorkOrder" ALTER COLUMN "workDate" DROP DEFAULT;
ALTER TABLE "WorkOrder" ALTER COLUMN "workDate" SET DATA TYPE DATE
  USING ((("workDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Ljubljana')::date);
