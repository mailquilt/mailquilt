import { emailBreakPoints } from "@repo/domain";

const LONGEST_WHOLE_PART = 20;

const KEPT_TOGETHER = 2;

/**
 * An email address or host that wraps only after "@" or a dot, not at a
 * hyphen or before its ending: "news@ / example.com", never "example. / com"
 * or "eu-west- / 1". A part longer than 20 characters may be wider than the
 * narrowest column, so it wraps inside like ordinary text instead of pushing
 * the column wider, and keeps its last two characters together, so "@" or "."
 * never starts a line.
 */
export const Breakable = ({ value }: { value: string }) => (
  <>
    {emailBreakPoints(value).map((part, index) =>
      part.length > LONGEST_WHOLE_PART ? (
        <span className="wrap-anywhere" key={`${index}-${part}`}>
          {part.slice(0, -KEPT_TOGETHER)}
          <span className="whitespace-nowrap">
            {part.slice(-KEPT_TOGETHER)}
          </span>
        </span>
      ) : (
        <span
          className="inline-block whitespace-nowrap"
          key={`${index}-${part}`}
        >
          {part}
        </span>
      )
    )}
  </>
);
