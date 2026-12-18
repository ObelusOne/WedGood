-- The estimated airport travel time moves into the Planning preferences form, so one save now
-- writes preferences, venue weights and the estimate atomically. The airport name and mileage
-- already on record are carried through unchanged (they have no field in the form).
drop function public.update_planning_preferences_and_weights(uuid, integer, jsonb, integer, integer, integer, integer, integer, integer, integer);

create function public.update_planning_preferences_and_weights(
  p_wedding uuid,
  p_expected_version integer,
  p_preferences jsonb,
  p_vibe integer,
  p_cost_value integer,
  p_location integer,
  p_guest_experience integer,
  p_layout integer,
  p_flexibility integer,
  p_service integer,
  p_airport_minutes integer default null
) returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  v_version integer;
  v_airport text;
  v_miles numeric;
begin
  v_version := public.update_planning_preferences(p_wedding, p_expected_version, p_preferences);
  v_version := public.update_venue_score_weights(p_wedding, v_version, p_vibe, p_cost_value,
    p_location, p_guest_experience, p_layout, p_flexibility, p_service);
  select nearest_airport, airport_distance_miles into v_airport, v_miles
    from public.weddings where id = p_wedding;
  -- Omitting the estimate (null) clears it; the function returns the same version when nothing changed.
  return public.update_wedding_airport(p_wedding, v_version, v_airport, p_airport_minutes, v_miles);
end;
$$;
revoke all on function public.update_planning_preferences_and_weights(uuid, integer, jsonb, integer, integer, integer, integer, integer, integer, integer, integer) from public, anon;
grant execute on function public.update_planning_preferences_and_weights(uuid, integer, jsonb, integer, integer, integer, integer, integer, integer, integer, integer) to authenticated;
