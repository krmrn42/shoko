-- Issue #35 (D25): a library of source type linear is read through a connection exactly when
-- that connection is Linear's, and Linear's connections read nothing else (a connection's
-- library holding no key is libraries_connection_ck, as for every provider). Libraries added with a pasted key are not changed: they keep
-- syncing with it until Linear's connection is switched on in production and they are moved
-- (a later change, the owner's question on issue #35).
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_linear_connection_ck" CHECK ((COALESCE("libraries"."connection_provider", '') = 'linear') = ("libraries"."source_type"::text = 'linear' AND "libraries"."connection_id" IS NOT NULL));