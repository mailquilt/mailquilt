import { Input, InputArea, InputGroup } from "@cloudflare/kumo";
import type { AnyFieldApi } from "@tanstack/react-form";

import { useFieldError } from "./field-error.tsx";

const TEXT_SAFARI_WONT_ZOOM_INTO = "max-sm:text-lg pointer-coarse:text-lg";
const TOUCH_FIELD_HEIGHT = "max-sm:h-11 pointer-coarse:h-11";

type InputProps = Omit<
  React.ComponentProps<typeof Input>,
  | "aria-invalid"
  | "className"
  | "description"
  | "error"
  | "label"
  | "name"
  | "onChange"
  | "value"
>;

const withLabelAction = (
  fieldControl: React.ReactNode,
  labelAction?: React.ReactNode
) =>
  labelAction === undefined ? (
    fieldControl
  ) : (
    <div className="mq-field-with-action">
      {fieldControl}
      <div className="mq-field-action">{labelAction}</div>
    </div>
  );

/**
 * A text field bound to a TanStack form field, drawn with Kumo's own field
 * parts. Its first error replaces the description under it, is tied to the
 * input through `aria-describedby`, and is announced each time the form is
 * submitted, even when it says the same thing as last time. `addon` sits at
 * the end of the input, such as a button to show a password, and `labelAction`
 * places an inline action at the right end of the label row. With `rows`,
 * it's a text area of that many lines, for text that runs over several,
 * and `areaRef` reaches it.
 */
export const FormField = ({
  addon,
  areaRef,
  className,
  description,
  disabled,
  field,
  label,
  labelAction,
  required,
  rows,
  size,
  ...inputProps
}: InputProps & {
  addon?: React.ReactNode;
  areaRef?: React.Ref<HTMLTextAreaElement>;
  className?: string;
  description?: React.ReactNode;
  field: AnyFieldApi;
  label: string;
  labelAction?: React.ReactNode;
  rows?: number;
}) => {
  const { error, message } = useFieldError(field);
  const invalid = message !== undefined;

  const control = {
    "aria-invalid": invalid,
    name: field.name,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      field.handleChange(event.target.value),
    value: String(field.state.value),
  };

  if (rows !== undefined) {
    return withLabelAction(
      <InputArea
        aria-invalid={invalid}
        autoComplete={inputProps.autoComplete}
        className={`${className ?? ""} ${TEXT_SAFARI_WONT_ZOOM_INTO}`}
        description={description}
        dir={inputProps.dir}
        disabled={disabled}
        error={error}
        id={inputProps.id}
        label={label}
        name={field.name}
        onChange={(event) => field.handleChange(event.target.value)}
        placeholder={inputProps.placeholder}
        ref={areaRef}
        required={required}
        rows={rows}
        value={String(field.state.value)}
      />,
      labelAction
    );
  }

  if (addon !== undefined) {
    return withLabelAction(
      <InputGroup
        className={`${className ?? ""} ${TOUCH_FIELD_HEIGHT}`}
        description={description}
        disabled={disabled}
        error={error}
        label={label}
        required={required}
        size={size}
      >
        <InputGroup.Input
          {...inputProps}
          {...control}
          className={TEXT_SAFARI_WONT_ZOOM_INTO}
        />
        <InputGroup.Addon align="end">{addon}</InputGroup.Addon>
      </InputGroup>,
      labelAction
    );
  }

  return withLabelAction(
    <Input
      {...inputProps}
      {...control}
      className={`${className ?? ""} ${TOUCH_FIELD_HEIGHT} ${TEXT_SAFARI_WONT_ZOOM_INTO}`}
      description={description}
      disabled={disabled}
      error={error}
      label={label}
      required={required}
      size={size}
    />,
    labelAction
  );
};
