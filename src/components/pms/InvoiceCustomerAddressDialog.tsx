import { useServerFn } from "@tanstack/react-start";
import { CustomerDialog } from "../NewContactDialog.tsx";
import { updatePmsInvoiceCustomerAddress } from "../../server/functions/pms.ts";

type ContactAddress = {
  id: string;
  name: string;
  email: string;
  strasse: string;
  plz: string;
  ort: string;
  land: string;
};

export function InvoiceCustomerAddressDialog({
  open,
  contact,
  onSaved,
  onClose,
}: {
  open: boolean;
  contact: ContactAddress;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const save = useServerFn(updatePmsInvoiceCustomerAddress);
  return (
    <CustomerDialog
      open={open}
      title="Kundenanschrift ergänzen"
      initial={contact}
      onSave={async (value) => {
        await save({ data: { contactId: contact.id, ...value } });
        await onSaved();
      }}
      onClose={onClose}
    />
  );
}
