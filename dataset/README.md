# AgriLabel AI Dataset Directory

Target: **15–20 real agricultural labels** (public PDFs, manufacturer leaflets, and team-captured product photos with permission), split into tuning vs held-out (~8 held-out labels frozen before dictionary tuning where dataset size allows).

## Rules

1. Keep real photographs and public PDFs separate from `outputs/simulated_degradation/`.
2. Never present simulated blur/darkness/rotation images as real-world camera testing.
3. Never commit private photographs containing personal/identifying information.
4. Annotate the six critical pesticide fields (plus fertilizer fields where applicable) using exact source quotations and explicit statuses: `PRESENT`, `NOT_VISIBLE`, `NOT_APPLICABLE`, `UNCERTAIN`.
5. Record which annotations actually received second-person review in `metadata/dataset_register.csv` and `annotations/*.json`.

## Current Status

- Real label collection & annotation: **PENDING** (awaiting team sourcing and native/second-person annotation).
- Templates provided:
  - `metadata/dataset_register.csv`
  - `annotations/annotation_template.json`

`images/` is intentionally empty: no private photographs or real labels are bundled. The register has headers only. `source_url` represents URL and `media_type` represents Photo/PDF type.
