export interface IComboBoxOption {
    label: string;
    value: string;
    /** Shown greyed out and cannot be picked. */
    disabled?: boolean;
    /** Small text under the label, e.g. why the option is disabled. */
    description?: string;
}

export type ComboBoxOptionInput = string | IComboBoxOption;

export const normalizeComboBoxOptions = (options: ComboBoxOptionInput[]): IComboBoxOption[] =>
    options.map((option) =>
        typeof option === "string" ? { label: option, value: option } : option
    );

/** The option for a value the list renders. */
export const comboBoxOptionOf = (options: IComboBoxOption[], value: string): IComboBoxOption =>
    options.find((option) => option.value === value) ?? { label: value, value };
