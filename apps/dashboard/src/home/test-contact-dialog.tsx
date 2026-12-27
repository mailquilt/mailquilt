import { Banner, Button } from "@cloudflare/kumo";
import { ContactEmail } from "@repo/domain";
import type { List, ListId, Organization } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Predicate, Schema } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import {
  TEST_CONTACT_ERROR_TAG,
  useAddTestContact,
  useLists,
} from "../audience/audience-api.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";

const TestContactForm = Schema.Struct({ email: ContactEmail });
const CREATE_TEST_LIST_VALUE = "__create_test_recipients__";

const testContactErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t add that test contact. Check your connection, then try again.",
    overrides: {
      AddressBlocked:
        "This email address is blocked from receiving emails in this organization.",
      BillingAccountReadOnly:
        "This organization is read-only. Ask an owner or admin to check billing.",
      RateLimited: "Too many requests right now. Wait a moment and try again.",
      [TEST_CONTACT_ERROR_TAG]: (taggedError) => taggedError.message,
    },
  });

const hasTestRecipientsList = (lists: readonly List[]) =>
  lists.some(
    (list) =>
      !list.doubleOptIn && list.name.trim().toLowerCase() === "test recipients"
  );

const defaultListSelectionFor = (lists: readonly List[]) => {
  const existingTestList = lists.find(
    (list) =>
      !list.doubleOptIn && list.name.trim().toLowerCase() === "test recipients"
  );

  if (existingTestList !== undefined) {
    return existingTestList.id;
  }

  return CREATE_TEST_LIST_VALUE;
};

/**
 * Dialog (bottom sheet on phones `< 640px`) for adding a single test recipient
 * during Step 4. When the Organization already has lists, offers picking one
 * or creating a single-opt-in `"Test recipients"` list; when none exist yet,
 * creates `"Test recipients"` automatically.
 */
export const TestContactDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const account = useAccount();
  const listsQuery = useLists(organization.id, { enabled: open });
  const addTestContact = useAddTestContact(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const listFieldId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const [selectedListChoice, setSelectedListChoice] = useState<string | null>(
    null
  );

  const listsLoading = listsQuery.isPending;
  const listsFailed = listsQuery.isError && listsQuery.data === undefined;
  const lists = useMemo(() => listsQuery.data ?? [], [listsQuery.data]);
  const showListPicker = !listsLoading && !listsFailed && lists.length > 0;
  const includeCreateOption = !hasTestRecipientsList(lists);

  const effectiveChoice =
    selectedListChoice !== null &&
    (selectedListChoice === CREATE_TEST_LIST_VALUE ||
      lists.some((list) => list.id === selectedListChoice))
      ? selectedListChoice
      : defaultListSelectionFor(lists);

  const listItems = useMemo(() => {
    const items: Record<string, string> = {};

    if (includeCreateOption) {
      items[CREATE_TEST_LIST_VALUE] =
        "Create “Test recipients” list (single opt-in)";
    }

    for (const list of lists) {
      items[list.id] = list.doubleOptIn
        ? `${list.name} (double opt-in)`
        : list.name;
    }

    return items;
  }, [includeCreateOption, lists]);

  const latestSelectionRef = useRef<{
    readonly effectiveChoice: string;
    readonly lists: readonly List[];
    readonly showListPicker: boolean;
  }>({ effectiveChoice, lists, showListPicker });

  useEffect(() => {
    latestSelectionRef.current = { effectiveChoice, lists, showListPicker };
  }, [effectiveChoice, lists, showListPicker]);

  const form = useForm({
    defaultValues: { email: account.email },
    onSubmit: ({ value }) => {
      if (addTestContact.isPending || listsLoading || listsFailed) {
        return;
      }

      const { email } = Schema.decodeSync(TestContactForm)(value);
      const latest = latestSelectionRef.current;

      const chosenList =
        latest.showListPicker &&
        latest.effectiveChoice !== CREATE_TEST_LIST_VALUE
          ? latest.lists.find((list) => list.id === latest.effectiveChoice)
          : undefined;

      const listId: ListId | undefined = chosenList?.id;

      addTestContact.mutate(
        listId === undefined ? { email } : { email, listId },
        {
          onSuccess: ({ contact, list }) => {
            toasts.add({
              title: `Added ${contact.email} to ${list.name}`,
            });
            onOpenChange(false);
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(TestContactForm) },
  });

  let description =
    "Choose which list receives this address so you can send a test campaign right away.";

  if (showListPicker) {
    description =
      "Subscribe this address to an existing list or create a single-opt-in “Test recipients” list so you can send a test campaign right away.";
  } else if (!listsLoading && !listsFailed) {
    description =
      "Mailquilt will create or reuse a single-opt-in “Test recipients” list and subscribe this address immediately so you can send a test campaign right away.";
  }

  return (
    <ActionDialog
      actionDisabled={listsLoading || listsFailed}
      actionLabel="Add test contact"
      busy={addTestContact.isPending}
      description={description}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={inputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Add a test contact"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          listeners={{
            onChange: () => {
              if (addTestContact.isError) {
                addTestContact.reset();
              }
            },
          }}
          name="email"
        >
          {(field) => (
            <FormField
              autoComplete="email"
              field={field}
              label="Email address"
              ref={inputRef}
              type="email"
            />
          )}
        </form.Field>
        {listsLoading ? (
          <output className="text-sm text-kumo-subtle">Loading lists…</output>
        ) : null}
        {listsFailed ? (
          <Banner
            description={
              <div className="flex flex-col items-start gap-2">
                <span>Check your connection, then try again.</span>
                <Button
                  aria-disabled={listsQuery.isFetching || undefined}
                  onClick={() => {
                    if (!listsQuery.isFetching) {
                      void listsQuery.refetch();
                    }
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {listsQuery.isFetching ? "Trying again…" : "Try again"}
                </Button>
              </div>
            }
            role="alert"
            title="Your lists didn’t load"
            variant="error"
          />
        ) : null}
        {showListPicker ? (
          <div className="flex flex-col gap-1.5">
            <label
              className="text-sm font-medium text-kumo-strong"
              htmlFor={listFieldId}
            >
              List
            </label>
            <LabeledSelect
              className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
              id={listFieldId}
              items={listItems}
              onValueChange={(value) => {
                if (Predicate.isString(value)) {
                  setSelectedListChoice(value);
                }
              }}
              value={effectiveChoice}
            >
              {includeCreateOption ? (
                <LabeledSelect.Option value={CREATE_TEST_LIST_VALUE}>
                  Create “Test recipients” list (single opt-in)
                </LabeledSelect.Option>
              ) : null}
              {lists.map((list) => (
                <LabeledSelect.Option key={list.id} value={list.id}>
                  {list.doubleOptIn
                    ? `${list.name} (double opt-in)`
                    : list.name}
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>
          </div>
        ) : null}
        {addTestContact.isError ? (
          <Banner
            role="alert"
            title={testContactErrorMessage(addTestContact.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};
