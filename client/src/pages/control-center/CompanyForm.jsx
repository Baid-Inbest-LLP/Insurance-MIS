import { useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { notifications } from '@mantine/notifications';
import { useCreateCompany, useUpdateCompany } from '../../hooks/useCompanies';
import { useLocationCities } from '../../hooks/useMasters';
import { getApiErrorMessage } from '../../lib/queryClient';
import FormField from '../../components/common/form/FormField';
import FormGrid from '../../components/common/form/FormGrid';
import FormModal from '../../components/common/form/FormModal';
import FormSection from '../../components/common/form/FormSection';
import ConfirmModal from '../../components/common/ConfirmModal';

const PHONE_REGEX = /^(\+91|91)?[6-9]\d{9}$/;
const GST_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const emptyBranch = (isFirst = false) => ({
  label: isFirst ? 'HQ' : '',
  street: '',
  city: '',
  state: '',
  zipCode: '',
  country: 'India',
  isDefault: isFirst,
});

const buildDefaultValues = (company) => ({
  name: company?.name || '',
  companyCode: company?.companyCode || '',
  email: company?.email || '',
  phone: company?.phone || '',
  taxId: company?.taxId || '',
  isActive: company ? company.isActive !== false : true,
  isReportingEntity: Boolean(company?.isReportingEntity),
  branches: company?.branches?.length
    ? company.branches.map((l) => ({ ...l, label: (l.label || '').toUpperCase() }))
    : [emptyBranch(true)],
});

export default function CompanyForm({ company, onClose }) {
  const isEdit = Boolean(company);
  const createCompany = useCreateCompany();
  const updateCompany = useUpdateCompany();
  const { data: locationCities = [] } = useLocationCities();
  const submitting = createCompany.isPending || updateCompany.isPending;
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const {
    register,
    control,
    handleSubmit,
    getValues,
    setValue,
    formState: { errors, isDirty },
  } = useForm({ defaultValues: buildDefaultValues(company) });

  const { fields, append, remove } = useFieldArray({ control, name: 'branches' });
  // fields[] only holds each row's initial values; watch for the live values (badges, headers).
  const branches = useWatch({ control, name: 'branches' }) || [];

  const cityOptionsFor = (branch) => {
    const options = [...locationCities];
    if (branch.city && !options.some((c) => c._id === branch.city)) {
      options.push({ _id: branch.city, name: branch.cityName || '' });
    }
    return options;
  };

  const registerUpper = (name, rules) => {
    const field = register(name, rules);
    return {
      ...field,
      onChange: (e) => {
        e.target.value = e.target.value.toUpperCase();
        return field.onChange(e);
      },
    };
  };

  const setDefault = (idx) => {
    branches.forEach((_, i) => setValue(`branches.${i}.isDefault`, i === idx));
  };

  const addBranch = () => append(emptyBranch(false));

  const removeBranch = (idx) => {
    if (fields.length <= 1) {
      notifications.show({ message: 'At least one branch required', color: 'red' });
      return;
    }
    remove(idx);
    const remaining = getValues('branches');
    if (remaining.length && !remaining.some((l) => l.isDefault)) {
      setValue('branches.0.isDefault', true);
    }
  };

  const onSubmit = async (data) => {
    const payload = {
      ...data,
      companyCode: data.companyCode.toUpperCase(),
      taxId: data.taxId.toUpperCase(),
    };

    try {
      if (isEdit) {
        await updateCompany.mutateAsync({ id: company._id, data: payload });
      } else {
        await createCompany.mutateAsync(payload);
      }
      notifications.show({
        message: isEdit ? 'Branch group updated' : 'Branch group created',
        color: 'green',
      });
      onClose();
    } catch (err) {
      notifications.show({
        message: getApiErrorMessage(err, 'Something went wrong'),
        color: 'red',
      });
    }
  };

  const requestClose = () => {
    if (isDirty && !submitting) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const discardChanges = () => {
    setConfirmDiscard(false);
    onClose();
  };

  const inputCls = (err) => `input-field text-sm ${err ? 'border-red-400 focus:ring-red-400' : ''}`;

  return (
    <>
    <FormModal
      open
      size="lg"
      gap="lg"
      title={isEdit ? 'Edit Branch Group' : 'Add New Branch Group'}
      subtitle={
        isEdit ? 'Update branch group information' : 'Add branch group information'
      }
      onClose={requestClose}
      onSubmit={handleSubmit(onSubmit)}
      submitting={submitting}
      submitLabel={isEdit ? 'Update Branch Group' : 'Create Branch Group'}
    >
      <FormSection title="Branch Group Information">
        <FormGrid columns={2}>
          <FormField label="Branch Group Name" required error={errors.name} span="full">
            <input
              className={inputCls(errors.name)}
              placeholder="Baid Inbest Llp"
              {...register('name', { required: 'Branch group name is required' })}
            />
          </FormField>

          <FormField label="Branch Group Code" required error={errors.companyCode}>
            <input
              className={`${inputCls(errors.companyCode)} font-mono`}
              placeholder="e.g. BILLP"
              {...registerUpper('companyCode', { required: 'Branch group code is required' })}
            />
          </FormField>

          <FormField label="Email" error={errors.email}>
            <input
              type="email"
              className={inputCls(errors.email)}
              placeholder="info@branchgroup.com"
              {...register('email', {
                pattern: { value: EMAIL_REGEX, message: 'Enter a valid email address' },
              })}
            />
          </FormField>

          <FormField label="Phone" error={errors.phone}>
            <input
              className={inputCls(errors.phone)}
              placeholder="e.g. 9876543210"
              maxLength={13}
              {...register('phone', {
                validate: (value) =>
                  !value ||
                  PHONE_REGEX.test(value.replace(/\s/g, '')) ||
                  'Enter a valid Indian phone number (e.g. 9876543210 or +919876543210)',
              })}
            />
          </FormField>

          <FormField label="GST No" error={errors.taxId}>
            <input
              className={`${inputCls(errors.taxId)} uppercase`}
              placeholder="e.g. 27AAPFU0939F1ZV"
              maxLength={15}
              {...registerUpper('taxId', {
                validate: (value) =>
                  !value ||
                  GST_REGEX.test(value.toUpperCase()) ||
                  'Enter a valid GST number (e.g. 27AAPFU0939F1ZV)',
              })}
            />
          </FormField>
        </FormGrid>

        <div className="flex items-center gap-2 mt-3">
          <input type="checkbox" id="companyActive" className="rounded" {...register('isActive')} />
          <label htmlFor="companyActive" className="company-form-checkbox-label">
            Active branch group
          </label>
        </div>
        <div className="flex items-center gap-2 mt-2">
          <input
            type="checkbox"
            id="companyReportingEntity"
            className="rounded"
            {...register('isReportingEntity')}
          />
          <label htmlFor="companyReportingEntity" className="company-form-checkbox-label">
            Use as reporting branch group for consolidated PDF reports
          </label>
        </div>
      </FormSection>

      <FormSection
        title="Branches"
        hint="Add one or more branches for this branch group"
        action={
          <button type="button" onClick={addBranch} className="btn-secondary text-xs py-1.5 px-3">
            + Add Branch
          </button>
        }
      >
        <div className="space-y-4">
          {fields.map((field, idx) => {
            const branch = branches[idx] || field;
            const branchErrors = errors.branches?.[idx] || {};
            return (
              <div
                key={field.id}
                className={`company-location-form-card ${
                  branch.isDefault ? 'company-location-form-card--default' : ''
                }`}
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <div
                      className={`company-location-index ${
                        branch.isDefault ? 'company-location-index--default' : ''
                      }`}
                    >
                      {idx + 1}
                    </div>
                    <span className="company-location-form-title">
                      {(branch.label || `Branch ${idx + 1}`)?.toUpperCase?.()}
                    </span>
                    {branch.isDefault && <span className="company-location-default-pill">Default</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    {!branch.isDefault && (
                      <button
                        type="button"
                        onClick={() => setDefault(idx)}
                        className="company-location-set-default"
                      >
                        Set as default
                      </button>
                    )}
                    {fields.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeBranch(idx)}
                        className="company-location-remove-btn"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M6 18L18 6M6 6l12 12"
                          />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>

                <FormGrid columns={2} gap="sm">
                  <FormField label="Branch Name" required error={branchErrors.label} span="full">
                    <input
                      className={inputCls(branchErrors.label)}
                      placeholder='e.g. "HQ", "BRO 1"'
                      {...registerUpper(`branches.${idx}.label`, {
                        required: 'Branch name is required',
                      })}
                    />
                  </FormField>

                  <FormField label="Street Address" required error={branchErrors.street} span="full">
                    <input
                      className={inputCls(branchErrors.street)}
                      placeholder="123 Main Street"
                      {...register(`branches.${idx}.street`, {
                        required: 'Street address is required',
                      })}
                    />
                  </FormField>

                  <FormField label="City" required error={branchErrors.city}>
                    <select
                      className={inputCls(branchErrors.city)}
                      {...register(`branches.${idx}.city`, { required: 'City is required' })}
                    >
                      <option value="">Select city</option>
                      {cityOptionsFor(branch).map((c) => (
                        <option key={c._id} value={c._id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </FormField>

                  <FormField label="State / Province" required error={branchErrors.state}>
                    <input
                      className={inputCls(branchErrors.state)}
                      placeholder="State"
                      {...register(`branches.${idx}.state`, { required: 'State is required' })}
                    />
                  </FormField>

                  <FormField label="ZIP / Postal Code" required error={branchErrors.zipCode}>
                    <input
                      className={inputCls(branchErrors.zipCode)}
                      placeholder="ZIP Code"
                      {...register(`branches.${idx}.zipCode`, { required: 'ZIP code is required' })}
                    />
                  </FormField>

                  <FormField label="Country" required error={branchErrors.country}>
                    <input
                      className={inputCls(branchErrors.country)}
                      placeholder="Country"
                      {...register(`branches.${idx}.country`, { required: 'Country is required' })}
                    />
                  </FormField>
                </FormGrid>
              </div>
            );
          })}
        </div>
      </FormSection>
    </FormModal>
    <ConfirmModal
      open={confirmDiscard}
      title="Discard unsaved changes?"
      message="Your changes to this branch group have not been saved."
      confirmLabel="Discard changes"
      cancelLabel="Keep editing"
      variant="warning"
      onConfirm={discardChanges}
      onCancel={() => setConfirmDiscard(false)}
    />
    </>
  );
}
