-- Wellbeing sessions are booked through scheduling like any other appointment: one bookable service
-- per wellbeing session type, at the fees in the wellbeing catalogue. Existing rows are left as they are.
INSERT INTO "clinical_services" ("code", "name", "description", "default_duration_minutes", "base_price_kobo") VALUES
 ('wellbeing-lifestyle-coaching', 'Lifestyle coaching', 'One-to-one coaching on everyday routines and personal goals.', 30, 4500),
 ('wellbeing-weight-loss', 'Weight loss', 'One-to-one coaching on habits and realistic goals for gradual weight loss.', 30, 4500),
 ('wellbeing-healthy-eating', 'Healthy eating support', 'Practical education on balanced eating and meal planning.', 30, 4500),
 ('wellbeing-stress-relaxation', 'Stress & relaxation', 'Breathing, relaxation and mindfulness techniques for everyday stress.', 30, 3500)
ON CONFLICT ("code") DO NOTHING;
