import { useState, useEffect } from "react";
import "./profile.css";

export type WorkDetails = {
  jobTitle?: string | null;
  department?: string | null;
  awayUntil?: string | null;
};
const labels: Record<string, string> = {
  operating: "Operating",
  paused: "Paused",
  maintenance: "Under maintenance",
  closed: "Closed",
  active: "Active",
  inactive: "Inactive",
  away: "Away",
  pending: "Pending",
};
export function Status({ value }: { value: string }) {
  return (
    <span className="swStatus" data-state={value}>
      {labels[value] ?? value}
    </span>
  );
}

export function Availability({
  person,
  compact = false,
}: {
  person: WorkDetails & { active?: boolean };
  compact?: boolean;
}) {
  const end = person.awayUntil ? Date.parse(person.awayUntil) : 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (end <= now) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(2147483647, end - now + 50),
    );
    return () => clearTimeout(timer);
  }, [end, now]);
  const away = person.active !== false && end > now;
  const value = person.active === false ? "inactive" : away ? "away" : "active";
  return (
    <span
      className="swPresence"
      title={
        away ? "Away until " + new Date(end).toLocaleString() : labels[value]
      }
    >
      <Status value={value} />
      {away && !compact && (
        <small>
          Until{" "}
          {new Date(end).toLocaleString(undefined, {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </small>
      )}
    </span>
  );
}

export function ProfileFields({
  phone,
  team,
}: {
  phone?: string | null;
  team?: WorkDetails;
}) {
  return (
    <>
      <label>
        Phone number
        <input
          name="phone"
          type="tel"
          autoComplete="tel"
          maxLength={32}
          defaultValue={phone ?? ""}
          placeholder="+1 202 555 0123"
          aria-describedby="swPhoneHint"
          onChange={(e) => {
            const input = e.currentTarget;
            const digits = input.value.replace(/[ ()-]/g, "");
            input.setCustomValidity(
              input.value && !/^\+[1-9]\d{7,14}$/.test(digits)
                ? "Include + and your country code, followed by your number (8 to 15 digits total)."
                : "",
            );
          }}
        />
      </label>
      <small id="swPhoneHint">
        Include the country code, such as +91 or +1. Only you can see this
        number. It isn’t used for sign-in.
      </small>
      {team && (
        <div className="swWorkDetails">
          <h3>Work details</h3>
          <small>
            Visible to this organization’s administrators. These fields don’t
            change your permissions.
          </small>
          <label>
            Job title
            <input
              name="jobTitle"
              maxLength={80}
              defaultValue={team.jobTitle ?? ""}
              placeholder="Store supervisor"
            />
          </label>
          <label>
            Department
            <input
              name="department"
              maxLength={80}
              defaultValue={team.department ?? ""}
              placeholder="Retail operations"
            />
          </label>
          <label>
            Availability
            <select name="availability" defaultValue="keep">
              <option value="keep">Keep current status</option>
              <option value="available">Active now</option>
              <option value="24">Away for 24 hours</option>
              <option value="48">Away for 48 hours</option>
            </select>
          </label>
          <small>
            Away switches back to Active automatically. You can still sign in
            and work.
          </small>
        </div>
      )}
    </>
  );
}
