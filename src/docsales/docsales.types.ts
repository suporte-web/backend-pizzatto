export type DocSalesSigner = {
  id: string | number;
  name: string;
  email: string;
  signing_order?: number;
  status: string | null;
  approved_at: string | null;
  url_to_sign?: string;
};

export type DocSalesDocument = {
  id: number;
  code: string;
  status: string;
  signing_order?: boolean;
  signers: DocSalesSigner[];
  approval?: {
    pdf_url?: string | null;
    storage?: { status: 'available' | 'archived' | 'restoring' };
  };
};

export type DocSalesCreate = {
  pdf: string;
  code: string;
  description: string;
  expiration_date: string;
  language: 'pt-BR';
  legislation: 'bra';
  signature_method: 'sign_button' | 'signature_upload';
  sign_initial: boolean;
  signing_order: true;
  signers: Array<{
    role: 'part';
    name: string;
    email: string;
    signing_order: number;
    delivery_method: { email: true; whatsapp: false };
    signature_positions: Record<
      string,
      Array<{
        x_percentage: number;
        y_percentage: number;
        signature_size: 'medium';
      }>
    >;
  }>;
};
