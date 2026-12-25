-- Search documents carry the ClarkCant package id (the `id` in `clarkcant.json`) beside the keywords, so a search for
-- the id ClarkCant shows finds the package. Indexing keeps it current; this adds it to documents written before.
UPDATE `packages_fts` SET `keywords` = `keywords` || ' ' || (
	SELECT json_extract(pv.`manifest`, '$.id') FROM `packages` p
	INNER JOIN `package_versions` pv ON pv.`package_id` = p.`id` AND pv.`version` = p.`latest_version`
	WHERE p.`id` = `packages_fts`.`package_id`
)
WHERE EXISTS (
	SELECT 1 FROM `packages` p
	INNER JOIN `package_versions` pv ON pv.`package_id` = p.`id` AND pv.`version` = p.`latest_version`
	WHERE p.`id` = `packages_fts`.`package_id` AND json_type(pv.`manifest`, '$.id') = 'text'
		-- A document that already carries the id is left alone, so running this again adds nothing.
		AND instr(' ' || `packages_fts`.`keywords` || ' ', ' ' || json_extract(pv.`manifest`, '$.id') || ' ') = 0
);
