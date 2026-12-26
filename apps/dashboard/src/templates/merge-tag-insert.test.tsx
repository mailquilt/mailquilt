import { ContactFieldIdSchema } from "@repo/domain";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DateTime } from "effect";
import { useRef, useState } from "react";
import { describe, expect, it } from "vitest";

import {
  buildMergeTagOptions,
  literalFallbackWarning,
  MergeTagInsertPopover,
} from "./merge-tag-insert.tsx";

const TAGS = buildMergeTagOptions([
  {
    createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00.000Z"),
    id: ContactFieldIdSchema.make("fld_01h455vb4pex5vsknk084sn02q"),
    key: "first_name",
    name: "First name",
    type: "text",
  },
]);

const PopoverHarness = ({
  initialValue = "",
  multiline = false,
}: {
  readonly initialValue?: string;
  readonly multiline?: boolean;
}) => {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  return (
    <div>
      <button type="button">Outside target</button>
      {multiline ? (
        <textarea
          aria-label="HTML body"
          onChange={(event) => setValue(event.target.value)}
          ref={textareaRef}
          value={value}
        />
      ) : (
        <input
          aria-label="Subject"
          onChange={(event) => setValue(event.target.value)}
          ref={inputRef}
          value={value}
        />
      )}
      <MergeTagInsertPopover
        currentValue={value}
        onInsert={setValue}
        tags={TAGS}
        targetLabel={multiline ? "HTML body" : "Subject"}
        targetRef={multiline ? textareaRef : inputRef}
      />
    </div>
  );
};

describe(MergeTagInsertPopover, () => {
  it("appends on an untouched target, inserts at caret once focused, and places caret after basic token", async () => {
    render(<PopoverHarness initialValue="Hello world" multiline />);

    const textarea = screen.getByLabelText<HTMLTextAreaElement>("HTML body");

    fireEvent.click(
      screen.getByRole("button", { name: "Insert merge tag into HTML body" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "{{ first_name }}" })
    );

    expect(textarea.value).toBe("Hello world{{ first_name }}");

    await waitFor(() => {
      expect(document.activeElement).toBe(textarea);
      expect(textarea.selectionStart).toBe(
        "Hello world{{ first_name }}".length
      );
    });

    textarea.focus();
    textarea.setSelectionRange(0, 0);

    fireEvent.click(
      screen.getByRole("button", { name: "Insert merge tag into HTML body" })
    );
    fireEvent.click(await screen.findByRole("button", { name: "{{ email }}" }));

    expect(textarea.value).toBe("{{ email }}Hello world{{ first_name }}");
    await waitFor(() => {
      expect(textarea.selectionStart).toBe("{{ email }}".length);
      expect(textarea.selectionEnd).toBe("{{ email }}".length);
    });
  });

  it("auto-selects literal fallback text inside quotes when inserting a fallback merge tag", async () => {
    render(<PopoverHarness initialValue="Hi " />);

    const subject = screen.getByLabelText<HTMLInputElement>("Subject");
    subject.focus();
    subject.setSelectionRange(3, 3);

    fireEvent.click(
      screen.getByRole("button", { name: "Insert merge tag into Subject" })
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "{{ first_name | default: 'fallback' }}",
      })
    );

    expect(subject.value).toBe("Hi {{ first_name | default: 'fallback' }}");

    await waitFor(() => {
      expect(document.activeElement).toBe(subject);
      expect(
        subject.value.slice(
          subject.selectionStart ?? 0,
          subject.selectionEnd ?? 0
        )
      ).toBe("fallback");
    });

    expect(literalFallbackWarning(subject.value, "<p>Body</p>", "HTML")).toBe(
      "subject"
    );
    expect(
      literalFallbackWarning(
        "Hi {{ first_name | default: 'friend' }}",
        "<p>{{ first_name | default: 'fallback' }}</p>",
        "HTML"
      )
    ).toBe("HTML");
    expect(literalFallbackWarning(subject.value, subject.value, "MJML")).toBe(
      "subject and MJML"
    );
    expect(literalFallbackWarning("Plain", "<p>Plain</p>", "HTML")).toBeNull();
  });

  it("includes preheader when reporting literal fallback placeholders", () => {
    const fallback = "{{ first_name | default: 'fallback' }}";

    expect(
      literalFallbackWarning("Plain", "<p>Plain</p>", "HTML", fallback)
    ).toBe("preheader");
    expect(
      literalFallbackWarning(fallback, "<p>Plain</p>", "HTML", fallback)
    ).toBe("subject and preheader");
    expect(
      literalFallbackWarning(fallback, fallback, "HTML content", fallback)
    ).toBe("subject, preheader, and HTML content");
  });

  it("returns focus to the trigger on Escape and preserves outside focus when dismissed externally", async () => {
    render(<PopoverHarness />);

    const trigger = screen.getByRole("button", {
      name: "Insert merge tag into Subject",
    });

    trigger.focus();
    fireEvent.click(trigger);

    const option = await screen.findByRole("button", { name: "{{ email }}" });
    fireEvent.keyDown(option, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "{{ email }}" })).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    await screen.findByRole("button", { name: "{{ email }}" });

    const outside = screen.getByRole("button", { name: "Outside target" });
    outside.focus();
    fireEvent.pointerDown(outside);
    fireEvent.mouseDown(outside);
    fireEvent.click(outside);

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "{{ email }}" })).toBeNull();
    });
    expect(document.activeElement).toBe(outside);
  });
});
