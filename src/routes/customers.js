import bcrypt from "bcryptjs";
import express from "express";
import multer from "multer";
import crypto from "crypto";
import { supabase } from "../lib/supabase.js";
import { requirePermission } from "../middleware/permissions.js";
import { authenticateAdmin } from "../middleware/adminAuth.js";
import { authenticate } from "./customerAuth.js";
import { rateLimit } from "../middleware/rateLimit.js";
import {
  normalizeEmail,
  normalizePhone,
  emailMatchPattern
} from "../lib/normalize.js";

const router = express.Router();

function generateSessionToken() {
  return crypto.randomBytes(48).toString("hex");
}
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024
  }
});

/*
=====================================================
CUSTOMERS ROUTES
JAY C O B FINANCIAL SERVICES
=====================================================
*/

/*
-----------------------------------------------------
HELPER: HASH PASSWORD
-----------------------------------------------------
*/
async function hashPassword(password) {

  return await bcrypt.hash(
    password,
    12
  );

}

/*
-----------------------------------------------------
GENERATE CUSTOMER ACCOUNT NUMBER
-----------------------------------------------------
*/
function generateAccountNumber() {

  const random =
    Math.floor(
      10000000 +
      Math.random() * 90000000
    );

  return `JCOB${random}`;
}

/*
-----------------------------------------------------
CREATE CUSTOMER
POST /api/customers/register
-----------------------------------------------------
*/
router.post(
  "/api/customers/register",
  rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    name: "customer-register"
  }),
  upload.single("kyc_file"),
  async (req, res) => {

    try {

      const {
        full_name,
        email,
        phone,
        password,
        address,
        id_number,
        date_of_birth,
        occupation,
        employment_number,
        residential_address,
        next_of_kin,
        next_of_kin_home_address,
        next_of_kin_phone_number,
        kyc_type,
        kyc_number
      } = req.body;

      const kyc_file = req.file;


      /*
      -----------------------------------------------------
      BASIC CUSTOMER VALIDATION
      -----------------------------------------------------
      */

      if (
        !full_name ||
        !email ||
        !phone ||
        !password
      ) {

        return res.status(400).json({
          success: false,
          message:
            "Full name, email, phone and password are required"
        });

      }


      if (
        String(password).length < 8
      ) {

        return res.status(400).json({
          success: false,
          message:
            "Password must be at least 8 characters long"
        });

      }


      /*
        Normalize contact fields.

        Emails are stored lowercase/trimmed because
        login looks them up lowercased — without this,
        a customer registering "Amara@example.com"
        could never log in. Phones are trimmed so the
        stored value matches the login lookup.
      */
      const normalizedEmail =
        normalizeEmail(email);

      const normalizedPhone =
        normalizePhone(phone);


      /*
        Format validation: presence was checked above;
        these reject obvious garbage before it reaches
        the database (and before duplicate checks run).
      */
      if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(
          normalizedEmail
        )
      ) {

        return res.status(400).json({
          success: false,
          message:
            "Please enter a valid email address."
        });

      }


      if (
        !/^\+?[0-9][0-9\s\-()]{6,19}$/.test(
          normalizedPhone
        )
      ) {

        return res.status(400).json({
          success: false,
          message:
            "Please enter a valid phone number."
        });

      }


      /*
      -----------------------------------------------------
      KYC VALIDATION
      -----------------------------------------------------
      */

      if (!kyc_type) {

        return res.status(400).json({
          success: false,
          message:
            "KYC document type is required"
        });

      }


      if (!kyc_number) {

        return res.status(400).json({
          success: false,
          message:
            "KYC document number is required"
        });

      }


      if (!kyc_file) {

        return res.status(400).json({
          success: false,
          message:
            "KYC document file is required"
        });

      }


      /*
        Only accept real document types. The mimetype is
        client supplied, so it is checked against BOTH
        the declared type and the file extension.
      */
      const allowedKycMimeTypes = [
        "application/pdf",
        "image/jpeg",
        "image/jpg",
        "image/png"
      ];

      const allowedKycExtensions = [
        ".pdf",
        ".jpg",
        ".jpeg",
        ".png"
      ];

      const originalName =
        String(
          kyc_file.originalname || ""
        ).toLowerCase();

      const lastDotIndex =
        originalName.lastIndexOf(".");

      const kycExtension =
        lastDotIndex > -1
          ? originalName.slice(lastDotIndex)
          : "";

      if (
        !allowedKycMimeTypes.includes(
          String(
            kyc_file.mimetype || ""
          ).toLowerCase()
        ) ||
        !allowedKycExtensions.includes(
          kycExtension
        )
      ) {

        return res.status(400).json({
          success: false,
          message:
            "KYC document must be a PDF, JPG or PNG file."
        });

      }


      /*
      -----------------------------------------------------
      CHECK WHETHER EMAIL ALREADY EXISTS
      -----------------------------------------------------
      */

      const {
        data: existingEmail,
        error: emailError
      } = await supabase
        .from("customers")
        .select("id")
        .ilike("email", emailMatchPattern(email))
        .limit(1)
        .maybeSingle();


      if (emailError) {

        return res.status(500).json({
          success: false,
          message:
            "Unable to check customer email",
        });

      }


      if (existingEmail) {

        return res.status(409).json({
          success: false,
          message:
            "A customer with this email already exists"
        });

      }


      /*
      -----------------------------------------------------
      CHECK WHETHER PHONE ALREADY EXISTS
      -----------------------------------------------------
      */

      const {
        data: existingPhone,
        error: phoneError
      } = await supabase
        .from("customers")
        .select("id")
        .eq("phone", normalizedPhone)
        .limit(1)
        .maybeSingle();


      if (phoneError) {

        return res.status(500).json({
          success: false,
          message:
            "Unable to check customer phone",
        });

      }


      if (existingPhone) {

        return res.status(409).json({
          success: false,
          message:
            "A customer with this phone number already exists"
        });

      }


      /*
      -----------------------------------------------------
      CREATE CUSTOMER ACCOUNT
      -----------------------------------------------------
      */

      const account_number =
        generateAccountNumber();

      const hash_password =
        await hashPassword(password);


      const {
        data,
        error
      } = await supabase
        .from("customers")
        .insert([
          {
            full_name,
            email: normalizedEmail,
            phone: normalizedPhone,
            hash_password,
            balance: 0,
            address:
              address || null,
            id_number:
              id_number || null,
            date_of_birth:
              date_of_birth || null,
            occupation:
              occupation || null,
            account_number,
            employment_number:
              employment_number || null,
            account_status:
              "active",
            failed_attempts:
              0,
            locked_until:
              null,
            role:
              "customer",
            is_verified:
              false,
            residential_address:
              residential_address || null,
            next_of_kin:
              next_of_kin || null,
            next_of_kin_home_address:
              next_of_kin_home_address || null,
            next_of_kin_phone_number:
              next_of_kin_phone_number || null
          }
        ])
        .select(
          `
          id,
          full_name,
          email,
          phone,
          balance,
          address,
          id_number,
          date_of_birth,
          occupation,
          account_number,
          employment_number,
          account_status,
          role,
          is_verified,
          residential_address,
          next_of_kin,
          next_of_kin_home_address,
          next_of_kin_phone_number,
          created_at,
          updated_at
          `
        )
        .single();


      if (error) {

        return res.status(500).json({
          success: false,
          message:
            "Customer registration failed",
        });

      }


      /*
      -----------------------------------------------------
      UPLOAD KYC DOCUMENT
      -----------------------------------------------------
      */

      const fileExtension =
        kyc_file.originalname.includes(".")
          ? kyc_file.originalname
              .split(".")
              .pop()
          : "bin";


      const filePath =
        `${data.id}/${Date.now()}-${crypto.randomUUID()}.${fileExtension}`;


      const {
        error: uploadError
      } = await supabase.storage
        .from("kyc-documents")
        .upload(
          filePath,
          kyc_file.buffer,
          {
            contentType:
              kyc_file.mimetype,
            upsert:
              false
          }
        );


      if (uploadError) {

        console.error(
          "KYC upload error:",
          uploadError
        );

        /*
          Compensating rollback: do not leave a customer
          row behind when its required KYC document could
          not be stored — the whole registration can then
          simply be retried.
        */
        const { error: cleanupError } =
          await supabase
            .from("customers")
            .delete()
            .eq("id", data.id);

        if (cleanupError) {
          console.error(
            "REGISTER ROLLBACK ERROR:",
            cleanupError
          );
        }

        return res.status(500).json({
          success: false,
          message:
            "Registration failed because the KYC document could not be uploaded. Please try again.",
        });

      }


      /*
      -----------------------------------------------------
      CREATE KYC RECORD
      -----------------------------------------------------
      */

      const {
        error: kycError
      } = await supabase
        .from("kyc")
        .insert([
          {
            customer_id:
              data.id,

            document_type:
              kyc_type,

            document_number:
              kyc_number,

            document_url:
              filePath,

            status:
              "PENDING",

            submitted_at:
              new Date().toISOString()
          }
        ]);


      if (kycError) {

        console.error(
          "KYC database error:",
          kycError
        );

        /*
          Compensating rollback: remove the uploaded
          document and the customer row so registration
          does not half-succeed.
        */
        try {
          const { error: storageCleanupError } =
            await supabase.storage
              .from("kyc-documents")
              .remove([filePath]);

          if (storageCleanupError) {
            console.warn(
              "REGISTER CLEANUP: could not remove uploaded KYC file:",
              storageCleanupError.message
            );
          }
        } catch (cleanupError) {
          console.warn(
            "REGISTER CLEANUP: storage cleanup failed:",
            cleanupError
          );
        }

        const { error: customerCleanupError } =
          await supabase
            .from("customers")
            .delete()
            .eq("id", data.id);

        if (customerCleanupError) {
          console.error(
            "REGISTER ROLLBACK ERROR:",
            customerCleanupError
          );
        }

        return res.status(500).json({
          success: false,
          message:
            "Registration failed because the KYC record could not be saved. Please try again.",
        });

      }


      /*
      -----------------------------------------------------
      CUSTOMER + KYC CREATED SUCCESSFULLY
      -----------------------------------------------------
      */

            /*
      -----------------------------------------------------
      CREATE CUSTOMER SESSION
      -----------------------------------------------------
      */

      const sessionToken =
        generateSessionToken();

      const now =
        new Date();

      const expiresAt =
        new Date(
          now.getTime() +
          24 * 60 * 60 * 1000
        );

      const ipAddress =
        req.headers["x-forwarded-for"]
          ?.split(",")[0]
          ?.trim() ||
        req.socket.remoteAddress ||
        null;

      const userAgent =
        req.headers["user-agent"] ||
        null;

      const deviceInfo =
        req.headers["sec-ch-ua"] ||
        userAgent ||
        null;


      const {
        error: sessionError
      } = await supabase
        .from("customer_sessions")
        .insert([
          {
            customer_id:
              data.id,

            session_token:
              sessionToken,

            ip_address:
              ipAddress,

            user_agent:
              userAgent,

            device_info:
              deviceInfo,

            expires_at:
              expiresAt.toISOString(),

            last_activity:
              now.toISOString(),

            is_active:
              true,

            logged_out_at:
              null
          }
        ]);


      if (sessionError) {

        console.error(
          "Customer session error:",
          sessionError
        );


        /*
          Compensating rollback: a registration that
          cannot issue a session must not leave a
          half-created account behind (the next
          attempt would hit "email already exists"
          with no way to log in).
        */
        if (kyc?.id) {

          await supabase
            .from("customer_kyc")
            .delete()
            .eq("id", kyc.id);

        }


        if (kyc?.storage_path) {

          try {

            await supabase.storage
              .from("customer-kyc-documents")
              .remove([kyc.storage_path]);

          } catch {
            /* best-effort cleanup */
          }

        }


        if (data?.id) {

          const { error: rollbackError } =
            await supabase
              .from("customers")
              .delete()
              .eq("id", data.id);


          if (rollbackError) {

            console.error(
              "Customer rollback error during registration:",
              rollbackError
            );

          }

        }


        return res.status(500).json({
          success: false,
          message:
            "Registration failed because the session could not be created. Please try again.",
        });

      }
      
      return res.status(201).json({
  success: true,
  message:
    "Customer registered successfully",
  session_token:
    sessionToken,
  expires_at:
    expiresAt.toISOString(),
  customer:
    data
});


    } catch (error) {

      return res.status(500).json({
        success: false,
        message:
          "Server error",
      });

    }

  }
);


/*
-----------------------------------------------------
GET CUSTOMER BY ID
GET /api/customers/:id
-----------------------------------------------------
*/
router.get(
  "/api/customers/:id",
  authenticate,
  async (req, res) => {

    try {

      const { id } =
        req.params;

      /*
        Customers may only read their own record.
        Admins use /api/admin/customers instead.
      */
      if (
        String(req.customerId) !==
        String(id)
      ) {

        return res.status(403).json({
          success: false,
          message:
            "You are not allowed to view this customer record."
        });

      }


      const {
        data,
        error
      } = await supabase
        .from("customers")
        .select("*")
        .eq("id", id)
        .maybeSingle();


      if (error) {

        return res.status(500).json({
          success: false,
          message:
            "Failed to retrieve customer",
        });

      }


      if (!data) {

        return res.status(404).json({
          success: false,
          message:
            "Customer not found"
        });

      }


      return res.json({
        success: true,
        customer:
          data
      });


    } catch (error) {

      return res.status(500).json({
        success: false,
        message:
          "Server error",
      });

    }

  }
);


/*
-----------------------------------------------------
GET CUSTOMER BY ACCOUNT NUMBER
GET /api/customers/account/:accountNumber
-----------------------------------------------------
*/
router.get(
  "/api/customers/account/:accountNumber",
  authenticateAdmin,
  async (req, res) => {

    try {

      const {
        accountNumber
      } = req.params;


      const {
        data,
        error
      } = await supabase
        .from("customers")
        .select("*")
        .eq(
          "account_number",
          accountNumber
        )
        .maybeSingle();


      if (error) {

        return res.status(500).json({
          success: false,
          message:
            "Failed to retrieve customer",
        });

      }


      if (!data) {

        return res.status(404).json({
          success: false,
          message:
            "Customer not found"
        });

      }


      return res.json({
        success: true,
        customer:
          data
      });


    } catch (error) {

      return res.status(500).json({
        success: false,
        message:
          "Server error",
      });

    }

  }
);


/*
-----------------------------------------------------
UPDATE CUSTOMER PROFILE
PUT /api/customers/:id
-----------------------------------------------------
*/
router.put(
  "/api/customers/:id",
  authenticateAdmin,
  async (req, res) => {

    try {

      const { id } =
        req.params;


      const allowedFields = [
        "full_name",
        "phone",
        "address",
        "id_number",
        "date_of_birth",
        "occupation",
        "employment_number",
        "residential_address",
        "next_of_kin",
        "next_of_kin_home_address",
        "next_of_kin_phone_number"
      ];


      const updates = {};


      for (
        const field
        of allowedFields
      ) {

        if (
          req.body[field] !==
          undefined
        ) {

          updates[field] =
            req.body[field];

        }

      }


      updates.updated_at =
        new Date().toISOString();


      const {
        data,
        error
      } = await supabase
        .from("customers")
        .update(updates)
        .eq("id", id)
        .select("*")
        .single();


      if (error) {

        return res.status(500).json({
          success: false,
          message:
            "Customer update failed",
        });

      }


      return res.json({
        success: true,
        message:
          "Customer profile updated successfully",
        customer:
          data
      });


    } catch (error) {

      return res.status(500).json({
        success: false,
        message:
          "Server error",
      });

    }

  }
);


/*
-----------------------------------------------------
ADMIN: GET ALL CUSTOMERS
GET /api/customers
-----------------------------------------------------
*/
router.get(
  "/api/customers",
  authenticateAdmin,
  requirePermission("customers.view"),
  async (req, res) => {

    try {

      const {
        data,
        error
      } = await supabase
        .from("customers")
        .select(
          `
          id,
          full_name,
          email,
          phone,
          balance,
          address,
          id_number,
          date_of_birth,
          occupation,
          account_number,
          employment_number,
          account_status,
          failed_attempts,
          locked_until,
          role,
          is_verified,
          residential_address,
          next_of_kin,
          next_of_kin_home_address,
          next_of_kin_phone_number,
          auth_user_id,
          created_at,
          updated_at
          `
        )
        .order(
          "created_at",
          {
            ascending:
              false
          }
        );


      if (error) {

        return res.status(500).json({
          success: false,
          message:
            "Failed to retrieve customers",
        });

      }


      return res.json({
        success: true,
        count:
          data.length,
        customers:
          data
      });


    } catch (error) {

      return res.status(500).json({
        success: false,
        message:
          "Server error",
      });

    }

  }
);


/*
-----------------------------------------------------
DELETE CUSTOMER
DELETE /api/customers/:id
-----------------------------------------------------
*/
router.delete(
  "/api/customers/:id",
  authenticateAdmin,
  async (req, res) => {

    try {

      const { id } =
        req.params;


      const {
        error
      } = await supabase
        .from("customers")
        .delete()
        .eq("id", id);


      if (error) {

        return res.status(500).json({
          success: false,
          message:
            "Customer deletion failed",
        });

      }


      return res.json({
        success: true,
        message:
          "Customer deleted successfully"
      });


    } catch (error) {

      return res.status(500).json({
        success: false,
        message:
          "Server error",
      });

    }

  }
);


export default router;
