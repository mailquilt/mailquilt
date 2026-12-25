-- mailquilt:no-transaction
UPDATE "automations"
SET "draft_definition" = jsonb_set(
  "draft_definition",
  '{steps}',
  (
    SELECT coalesce(
      jsonb_agg(
        CASE
          WHEN elem->>'kind' = 'wait'
            AND elem->'schedule'->>'kind' = 'duration'
            AND elem->'schedule'->>'unit' = 'days'
            AND jsonb_typeof(elem->'schedule'->'amount') = 'number'
            AND (elem->'schedule'->>'amount')::numeric > 365
          THEN jsonb_set(elem, '{schedule,amount}', '365'::jsonb)
          WHEN elem->>'kind' = 'wait'
            AND elem->'schedule'->>'kind' = 'duration'
            AND elem->'schedule'->>'unit' = 'hours'
            AND jsonb_typeof(elem->'schedule'->'amount') = 'number'
            AND (elem->'schedule'->>'amount')::numeric > 8760
          THEN jsonb_set(elem, '{schedule,amount}', '8760'::jsonb)
          ELSE elem
        END
        ORDER BY ord
      ),
      '[]'::jsonb
    )
    FROM jsonb_array_elements("draft_definition"->'steps') WITH ORDINALITY AS t(elem, ord)
  )
)
WHERE jsonb_typeof("draft_definition"->'steps') = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements("draft_definition"->'steps') AS elem
    WHERE elem->>'kind' = 'wait'
      AND elem->'schedule'->>'kind' = 'duration'
      AND jsonb_typeof(elem->'schedule'->'amount') = 'number'
      AND (
        (elem->'schedule'->>'unit' = 'days' AND (elem->'schedule'->>'amount')::numeric > 365)
        OR (elem->'schedule'->>'unit' = 'hours' AND (elem->'schedule'->>'amount')::numeric > 8760)
      )
  );--> statement-breakpoint
UPDATE "automation_versions"
SET "steps" = (
  SELECT coalesce(
    jsonb_agg(
      CASE
        WHEN elem->>'kind' = 'wait'
          AND elem->'schedule'->>'kind' = 'duration'
          AND elem->'schedule'->>'unit' = 'days'
          AND jsonb_typeof(elem->'schedule'->'amount') = 'number'
          AND (elem->'schedule'->>'amount')::numeric > 365
        THEN jsonb_set(elem, '{schedule,amount}', '365'::jsonb)
        WHEN elem->>'kind' = 'wait'
          AND elem->'schedule'->>'kind' = 'duration'
          AND elem->'schedule'->>'unit' = 'hours'
          AND jsonb_typeof(elem->'schedule'->'amount') = 'number'
          AND (elem->'schedule'->>'amount')::numeric > 8760
        THEN jsonb_set(elem, '{schedule,amount}', '8760'::jsonb)
        ELSE elem
      END
      ORDER BY ord
    ),
    '[]'::jsonb
  )
  FROM jsonb_array_elements("steps") WITH ORDINALITY AS t(elem, ord)
)
WHERE jsonb_typeof("steps") = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements("steps") AS elem
    WHERE elem->>'kind' = 'wait'
      AND elem->'schedule'->>'kind' = 'duration'
      AND jsonb_typeof(elem->'schedule'->'amount') = 'number'
      AND (
        (elem->'schedule'->>'unit' = 'days' AND (elem->'schedule'->>'amount')::numeric > 365)
        OR (elem->'schedule'->>'unit' = 'hours' AND (elem->'schedule'->>'amount')::numeric > 8760)
      )
  );
