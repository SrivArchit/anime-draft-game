import { useState, type ComponentProps, type ReactNode } from 'react';
import { FieldProblem } from './Problem.tsx';

type TextFieldProps = Omit<ComponentProps<'input'>, 'onChange'> & {
  id: string;
  label: string;
  /** Always there under the field, such as how long a password must be. A problem takes its place. */
  hint?: string;
  problem: string | null;
  onChange: (value: string) => void;
  /** Something inside the field, at its right end. */
  children?: ReactNode;
};

/** A field in a window, with its label above it. `...input` is everything else, for the <input>. */
export function TextField({ id, label, hint, problem, onChange, children, ...input }: TextFieldProps) {
  return (
    <div className="mt-4">
      <label htmlFor={id} className="mb-1.5 block text-[15px] text-text-2">
        {label}
      </label>
      <div className="relative">
        <input
          {...input}
          id={id}
          name={id}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={problem !== null}
          aria-describedby={`${id}-problem ${id}-hint`}
          className={`m-0 h-12 w-full min-w-0 bg-bg-2 text-[18px] font-bold aria-invalid:border-highlight ${children ? 'pr-[72px]' : ''}`}
        />
        {children}
      </div>
      {hint && problem === null && (
        <p id={`${id}-hint`} className="mt-1.5 text-[14px] leading-snug text-text-2">
          {hint}
        </p>
      )}
      <FieldProblem id={id} text={problem} />
    </div>
  );
}

/** A password, with a button that shows what was typed. */
export function PasswordField({ label, ...props }: Omit<TextFieldProps, 'type' | 'children'>) {
  const [isShown, setIsShown] = useState(false);
  return (
    <TextField {...props} label={label} type={isShown ? 'text' : 'password'} spellCheck={false} autoCapitalize="none">
      <button
        type="button"
        aria-label={`${isShown ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
        onClick={() => setIsShown(!isShown)}
        className="absolute inset-y-0 right-0 m-0 w-16 cursor-pointer border-0 bg-transparent p-0 text-[15px] font-bold text-highlight underline decoration-2 underline-offset-4 hover:text-text"
      >
        {isShown ? 'Hide' : 'Show'}
      </button>
    </TextField>
  );
}
