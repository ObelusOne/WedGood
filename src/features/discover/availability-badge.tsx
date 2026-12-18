import { Badge, type BadgeTone } from "@/components/ui/badge";
import { availabilityLabel, type Availability } from "@/domain/candidates/input";

const TONE: Record<Availability, BadgeTone> = {
  available: "confirmed",
  limited: "pending",
  unavailable: "neutral",
};

/** The availability status as a pill. Nothing is shown for "not checked yet". */
export function AvailabilityBadge({
  value,
  className,
}: {
  value: Availability | null;
  className?: string;
}) {
  if (value === null) return null;
  return (
    <Badge tone={TONE[value]} {...(className && { className })}>
      {availabilityLabel(value)}
    </Badge>
  );
}
