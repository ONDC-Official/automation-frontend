import { ComboBox } from "@components/Shadcn/ComboBox";
import type { ComboBoxOptionInput } from "@components/Shadcn/ComboBox/combo-box-options";
import { TextField } from "@components/Shadcn/TextField";
import type {
    IFlowFieldsProps,
    IStarterFormValues,
} from "@pages/protocol-playground/ui/starter/types";
import type { Control, FieldPath } from "react-hook-form";

interface IControlledTextFieldProps {
    control: Control<IStarterFormValues>;
    name: FieldPath<IStarterFormValues>;
    label: string;
    placeholder: string;
    required?: boolean;
}

const ControlledTextField = ({
    control,
    name,
    label,
    placeholder,
    required,
}: IControlledTextFieldProps) => (
    <TextField
        control={control}
        name={name}
        label={label}
        placeholder={placeholder}
        required={required}
    />
);

interface IOptionOrTextFieldProps {
    control: Control<IStarterFormValues>;
    name: FieldPath<IStarterFormValues>;
    label: string;
    options: ComboBoxOptionInput[];
    comboPlaceholder: string;
    textPlaceholder: string;
    required?: boolean;
    onValueChange?: () => void;
}

const OptionOrTextField = ({
    control,
    name,
    label,
    options,
    comboPlaceholder,
    textPlaceholder,
    required,
    onValueChange,
}: IOptionOrTextFieldProps) =>
    options.length > 0 ? (
        <ComboBox
            control={control}
            name={name}
            label={label}
            options={options}
            placeholder={comboPlaceholder}
            required={required}
            onValueChange={onValueChange}
        />
    ) : (
        <ControlledTextField
            control={control}
            name={name}
            label={label}
            placeholder={textPlaceholder}
            required={required}
        />
    );

export const FlowFields = ({
    control,
    domainOptions,
    versionOptions,
    flowOptions,
    onDomainChange,
}: IFlowFieldsProps) => (
    <div className="flex flex-col gap-5">
        <OptionOrTextField
            control={control}
            name="domain"
            label="Domain"
            options={domainOptions}
            comboPlaceholder="Select a domain..."
            textPlaceholder="e.g., mobility, logistics, retail"
            required
            onValueChange={onDomainChange}
        />

        <OptionOrTextField
            control={control}
            name="version"
            label="Version"
            options={versionOptions}
            comboPlaceholder="Select a version..."
            textPlaceholder="e.g., 2.0.1, 1.5.3"
            required
        />

        <OptionOrTextField
            control={control}
            name="flowId"
            label="Flow ID"
            options={flowOptions}
            comboPlaceholder="Select a flow..."
            textPlaceholder="Enter unique flow identifier"
            required
        />

        <ControlledTextField
            control={control}
            name="useCaseId"
            label="Use Case ID"
            placeholder="e.g. UCS-001"
        />

        <ControlledTextField
            control={control}
            name="description"
            label="Description"
            placeholder="What does this flow test?"
        />
    </div>
);

export default FlowFields;
