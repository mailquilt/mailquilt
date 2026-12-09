import { useForm } from "@tanstack/react-form";
import { fireEvent, render, screen } from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { FormField } from "./form-field.tsx";
import { submitForm } from "./submit-form.ts";

const TITLE_MISSING = "Enter a title.";
const SUMMARY_MISSING = "Enter a summary.";

const Note = Schema.Struct({
  summary: Schema.String.check(Schema.isNonEmpty({ message: SUMMARY_MISSING })),
  title: Schema.String.check(Schema.isNonEmpty({ message: TITLE_MISSING })),
});

const makeSubmissionGate = () => {
  const started = Deferred.makeUnsafe<boolean>();
  const release = Deferred.makeUnsafe<boolean, Error>();

  return {
    fail: (error: Error) => {
      Deferred.doneUnsafe(release, Effect.fail(error));
    },
    resolve: () => {
      Deferred.doneUnsafe(release, Effect.succeed(true));
    },
    submit: async () => {
      Deferred.doneUnsafe(started, Effect.succeed(true));

      await Effect.runPromise(Deferred.await(release));
    },
    waitUntilStarted: () => Effect.runPromise(Deferred.await(started)),
  };
};

const AsyncSubmitForm = ({
  formLabel,
  onSubmit,
  onSubmitResult,
}: {
  formLabel: string;
  onSubmit: () => Promise<void> | void;
  onSubmitResult?: (result: Promise<void>) => void;
}) => {
  const form = useForm({
    defaultValues: { name: "Acme" },
    onSubmit: () => onSubmit(),
  });

  return (
    <form
      aria-label={formLabel}
      noValidate
      onSubmit={(event) => {
        const result = submitForm(event, form);
        onSubmitResult?.(result);
      }}
    >
      <form.Field name="name">
        {(field) => <FormField field={field} label={`${formLabel} name`} />}
      </form.Field>
      <button type="submit">Save {formLabel}</button>
    </form>
  );
};

const ValidatedNoteForm = ({
  onSubmit,
  onSubmitResult,
}: {
  onSubmit: () => Promise<void> | void;
  onSubmitResult?: (result: Promise<void>) => void;
}) => {
  const form = useForm({
    defaultValues: { summary: "", title: "" },
    onSubmit: () => onSubmit(),
    validators: { onSubmit: Schema.toStandardSchemaV1(Note) },
  });

  return (
    <form
      aria-label="Note"
      noValidate
      onSubmit={(event) => {
        const result = submitForm(event, form);
        onSubmitResult?.(result);
      }}
    >
      <form.Field name="title">
        {(field) => <FormField field={field} label="Title" />}
      </form.Field>
      <form.Field name="summary">
        {(field) => <FormField field={field} label="Summary" />}
      </form.Field>
      <button type="submit">Save note</button>
    </form>
  );
};

describe(submitForm, () => {
  it("ignores a second submit while the first submission is in flight", async () => {
    const gate = makeSubmissionGate();
    let calls = 0;
    const results: Promise<void>[] = [];

    render(
      <AsyncSubmitForm
        formLabel="Campaign"
        onSubmit={() => {
          calls += 1;

          return gate.submit();
        }}
        onSubmitResult={(result) => results.push(result)}
      />
    );

    const formElement = screen.getByRole("form", { name: "Campaign" });
    const firstAllowed = fireEvent.submit(formElement);
    const secondAllowed = fireEvent.submit(formElement);

    expect(firstAllowed).toBeFalsy();
    expect(secondAllowed).toBeFalsy();

    await gate.waitUntilStarted();
    gate.resolve();
    await Promise.all(results);

    expect(calls).toBe(1);
  });

  it("allows submitting again after a submission resolves", async () => {
    const gates = [makeSubmissionGate(), makeSubmissionGate()] as const;
    let calls = 0;
    const results: Promise<void>[] = [];

    render(
      <AsyncSubmitForm
        formLabel="List"
        onSubmit={() => {
          const gate = gates[calls];
          calls += 1;

          return gate?.submit();
        }}
        onSubmitResult={(result) => results.push(result)}
      />
    );

    const formElement = screen.getByRole("form", { name: "List" });
    fireEvent.submit(formElement);
    await gates[0].waitUntilStarted();
    gates[0].resolve();
    await results[0];

    fireEvent.submit(formElement);
    await gates[1].waitUntilStarted();
    gates[1].resolve();
    await results[1];

    expect(calls).toBe(2);
  });

  it("allows submitting again after a submission rejects", async () => {
    const gates = [makeSubmissionGate(), makeSubmissionGate()] as const;
    let calls = 0;
    const results: Promise<void>[] = [];

    render(
      <AsyncSubmitForm
        formLabel="Organization"
        onSubmit={() => {
          const gate = gates[calls];
          calls += 1;

          return gate?.submit();
        }}
        onSubmitResult={(result) => results.push(result)}
      />
    );

    const formElement = screen.getByRole("form", { name: "Organization" });
    fireEvent.submit(formElement);
    await gates[0].waitUntilStarted();
    gates[0].fail(new Error("Request failed"));
    await expect(results[0]).rejects.toThrow("Request failed");

    fireEvent.submit(formElement);
    await gates[1].waitUntilStarted();
    gates[1].resolve();
    await results[1];

    expect(calls).toBe(2);
  });

  it("allows two distinct forms to submit concurrently", async () => {
    const first = makeSubmissionGate();
    const second = makeSubmissionGate();
    let firstCalls = 0;
    let secondCalls = 0;
    const results: Promise<void>[] = [];

    render(
      <>
        <AsyncSubmitForm
          formLabel="First"
          onSubmit={() => {
            firstCalls += 1;

            return first.submit();
          }}
          onSubmitResult={(result) => results.push(result)}
        />
        <AsyncSubmitForm
          formLabel="Second"
          onSubmit={() => {
            secondCalls += 1;

            return second.submit();
          }}
          onSubmitResult={(result) => results.push(result)}
        />
      </>
    );

    fireEvent.submit(screen.getByRole("form", { name: "First" }));
    fireEvent.submit(screen.getByRole("form", { name: "Second" }));

    await Promise.all([first.waitUntilStarted(), second.waitUntilStarted()]);

    first.resolve();
    second.resolve();
    await Promise.all(results);

    expect(firstCalls).toBe(1);
    expect(secondCalls).toBe(1);
  });

  it("moves focus to the first invalid control in page order and allows resubmitting", async () => {
    let calls = 0;
    const results: Promise<void>[] = [];

    render(
      <ValidatedNoteForm
        onSubmit={() => {
          calls += 1;
        }}
        onSubmitResult={(result) => results.push(result)}
      />
    );

    const title = screen.getByLabelText("Title");
    const summary = screen.getByLabelText("Summary");
    const formElement = screen.getByRole("form", { name: "Note" });

    summary.focus();
    fireEvent.submit(formElement);
    await results[0];

    expect(calls).toBe(0);
    expect(document.activeElement).toBe(title);

    fireEvent.change(title, { target: { value: "Weekly update" } });
    fireEvent.change(summary, { target: { value: "News for members" } });
    fireEvent.submit(formElement);
    await results[1];

    expect(calls).toBe(1);
  });
});
