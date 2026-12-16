/*
 * Shop settings. Products, categories and swap rates are edited in the admin dashboard (/admin).
 */
window.NEBULA = {
  config: {
    // Safe to be public: the database rules in supabase/schema.sql limit what these can do.
    // Never put the secret or service_role key in this file or anywhere in this website.
    supabaseUrl: "https://xvuxzsmjpdmvqsuyvjbz.supabase.co",
    supabaseKey: "sb_publishable_2qp3yw099Z23MuQs0vnvzg_Nyu2zSNd",
    // International format, digits only, e.g. "2348012345678". Orders are sent here.
    whatsapp: "",
    // Shown in the header and footer when filled in, e.g. "+234 801 234 5678".
    phone: "",
    email: "",
    address: "",
    currency: "₦"
  }
};
