-- Bed changes can be made by checkout_stay, which runs with an empty search path.
CREATE OR REPLACE FUNCTION public.sync_property_total_beds()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_property_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT property_id INTO v_property_id FROM public.rooms WHERE id = OLD.room_id;
  ELSE
    SELECT property_id INTO v_property_id FROM public.rooms WHERE id = NEW.room_id;
  END IF;

  IF v_property_id IS NOT NULL THEN
    UPDATE public.properties
    SET total_beds = (
      SELECT COUNT(*)
      FROM public.beds b
      JOIN public.rooms r ON r.id = b.room_id
      WHERE r.property_id = v_property_id
        AND r.status = 'active'
    )
    WHERE id = v_property_id;
  END IF;

  RETURN NULL;
END;
$$;
