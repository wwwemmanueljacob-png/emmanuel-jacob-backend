/*
  dotenv MUST be the first import: ./lib/supabase.js and
  ./services/smsService.js read process.env while modules
  are being evaluated, so .env values have to be loaded
  before any local module runs. (ES modules evaluate
  imports in source order.)
*/
import "dotenv/config";

import express from "express";
import cors from "cors";
import compression from "compression";
import crypto from "crypto";

import { supabase } from "./lib/supabase.js";
import {
  authenticateAdmin,
  cacheAdminSession,
  evictAdminSession,
  evictAllAdminSessions
} from "./middleware/adminAuth.js";

import { requirePermission } from "./middleware/permissions.js";
import { rateLimit } from "./middleware/rateLimit.js";
import {
  addMonths,
  computeLoanTotals,
  computeScheduleAmounts
} from "./lib/loanMath.js";

import testSupabaseRouter from "./testSupabase.js";
import customersRouter from "./routes/customers.js";
import customerAuthRouter, {
  authenticate
} from "./routes/customerAuth.js";
import savingsRouter from "./routes/savings.js";
import loansRouter from "./routes/loans.js";
import transactionsRouter from "./routes/transactions.js";
import statementsRouter from "./routes/statements.js";
import kycRouter from "./routes/kyc.js";
import supportRouter from "./routes/support.js";
import adminFeesRouter from "./routes/AdminFees.js";
import adminSavingsRouter from "./routes/AdminSavings.js";
import adminDepositsRouter from "./routes/AdminDeposits.js";
import adminActiveLoansRouter from "./routes/AdminActiveLoans.js";
import adminStatementsRouter from "./routes/AdminStatements.js";
import adminKYCRouter from "./routes/AdminKYC.js";
import customerKYCRouter from "./routes/CustomerKYC.js";
import repaymentsRouter from "./routes/repayments.js";
import followupsRouter from "./routes/followups.js";
import loanDocumentsRouter from "./routes/loanDocuments.js";
import reportsRouter from "./routes/reports.js";
import settingsRouter from "./routes/settings.js";
import notificationsRouter from "./routes/notifications.js";
import {
  createNotification,
  notifyCustomer
} from "./lib/notifications.js";
import {
  sendSMS,
  queueCustomerSMS
} from "./services/smsService.js";
import onekhusaWebhookRouter from "./routes/onekhusaWebhook.js";
import withdrawalsRouter from "./routes/withdrawals.js";
import customerDepositsRouter from "./routes/customerDeposits.js";
import customerTransfersRouter from "./routes/customerTransfers.js";
import adminDepositRequestsRouter from "./routes/adminDepositRequests.js";
import adminDepositRequestActionsRouter from "./routes/adminDepositRequestActions.js";
import adminSchedulesRouter from "./routes/AdminSchedules.js";
import loanProductsRouter from "./routes/loanProducts.js";
import permissionsRouter from "./routes/permissions.js";

const app = express();

/* Do not advertise the framework in response headers. */
app.disable("x-powered-by");

/*
  Railway terminates TLS and proxies requests from a
  single hop. Trusting exactly that hop makes req.ip
  the real client IP (derived from the X-Forwarded-For
  entry appended by Railway) instead of a value the
  client could forge.
*/
app.set("trust proxy", 1);

/*
  GZIP compression for compressible responses —
  typical JSON payloads shrink by 70-80%.
*/
app.use(compression());

const PORT = process.env.PORT || 3000;


/* =========================================
   MIDDLEWARE
========================================= */

/*
  CORS ALLOWLIST

  The API used to answer with Access-Control-Allow-Origin: *,
  which let any website call it with a stolen bearer token.
  Only the known site origins may cross-origin call the API
  now; override with the CORS_ORIGINS environment variable
  (comma separated) when the frontend moves.
*/
const DEFAULT_CORS_ORIGINS = [
  "https://wwwemmanueljacob-png.github.io",
  "https://emmanueljacob.github.io",
  "https://emmanueljacobgithubio-production.up.railway.app",
  "http://localhost:8080",
  "http://localhost:3000"
];

const allowedCorsOrigins = (
  process.env.CORS_ORIGINS ||
  DEFAULT_CORS_ORIGINS.join(",")
)
  .split(",")
  .map(origin => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      /*
        Requests without an Origin header (server-to-server,
        webhooks, curl) are allowed; browser requests must
        match the allowlist.
      */
      if (
        !origin ||
        allowedCorsOrigins.includes(origin)
      ) {
        return callback(null, true);
      }

      return callback(null, false);
    },
    methods: [
      "GET",
      "POST",
      "PUT",
      "DELETE",
      "OPTIONS"
    ],
    allowedHeaders: [
      "Content-Type",
      "Authorization"
    ]
  })
);

/*
  BASIC SECURITY HEADERS
  (helmet-equivalent basics without a new dependency)
*/
app.use((req, res, next) => {
  res.setHeader(
    "X-Content-Type-Options",
    "nosniff"
  );
  res.setHeader(
    "X-Frame-Options",
    "DENY"
  );
  res.setHeader(
    "Referrer-Policy",
    "no-referrer"
  );
  res.setHeader(
    "Cross-Origin-Opener-Policy",
    "same-origin"
  );
  res.setHeader(
    "Strict-Transport-Security",
    "max-age=31536000; includeSubDomains"
  );
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()"
  );
  /*
    The API only serves JSON, so a deny-everything
    policy is safe: it cannot affect other pages that
    call the API (their own document policy governs
    those requests).
  */
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  );
  next();
});

app.use(
    "/api/payments/onekhusa/webhook",
    express.raw({
        type: "application/json"
    })
);
app.use(express.json());

/*
  Diagnostic DB probe route. Never exposed in a normal
  deployment — enable explicitly with ENABLE_TEST_ROUTES=true.
*/
if (
  String(
    process.env.ENABLE_TEST_ROUTES || ""
  )
    .trim()
    .toLowerCase() === "true"
) {
  app.use(testSupabaseRouter);
}

app.use(customersRouter);
app.use(customerAuthRouter);
app.use("/api/savings", savingsRouter);
app.use(loansRouter);
app.use(transactionsRouter);
app.use(statementsRouter);
app.use(kycRouter);
app.use(supportRouter);

app.use(
  "/api/admin/fees",
  authenticateAdmin,
  adminFeesRouter
);

app.use(
  "/api/admin/savings",
  authenticateAdmin,
  adminSavingsRouter
);

app.use(
  "/api/admin/deposits",
  authenticateAdmin,
  adminDepositsRouter
);

app.use(
  "/api/admin/active-loans",
  authenticateAdmin,
  adminActiveLoansRouter
);

app.use(
  "/api/admin/statements",
  authenticateAdmin,
  adminStatementsRouter
);

app.use(
  "/api/admin/kyc",
  authenticateAdmin,
  adminKYCRouter
);

app.use(
  "/api/kyc",
  customerKYCRouter
);

app.use(repaymentsRouter);
app.use(followupsRouter);
app.use(loanDocumentsRouter);
app.use(reportsRouter);
app.use(settingsRouter);
app.use(notificationsRouter);
app.use(onekhusaWebhookRouter);
app.use(withdrawalsRouter);
app.use(customerDepositsRouter);
app.use(customerTransfersRouter);
app.use(adminDepositRequestsRouter);
app.use(adminDepositRequestActionsRouter);

app.use(
  "/api/admin/schedules",
  authenticateAdmin,
  adminSchedulesRouter
);

app.use("/api/admin/loan-products", loanProductsRouter);
app.use(
  permissionsRouter
);


/* =========================================
   ADMIN CONFIGURATION

   CHANGE THESE USING RAILWAY VARIABLES
========================================= */

const ADMIN_EMAIL =
  process.env.ADMIN_EMAIL ||
  "admin@jaycobfinancial.com";

/*
  ADMIN_PASSWORD must come from the environment.

  There is deliberately no default password anymore:
  a missing variable generates a random password for
  this process and prints it once at startup, so the
  API never falls back to a shared credential such as
  "admin123456".
*/
const ADMIN_PASSWORD = (() => {

  if (process.env.ADMIN_PASSWORD) {
    return process.env.ADMIN_PASSWORD;
  }

  const generated = crypto
    .randomBytes(18)
    .toString("hex");

  console.warn(
    "WARNING: ADMIN_PASSWORD is not set. " +
    "A random admin password was generated for this process. " +
    "Set the ADMIN_PASSWORD environment variable to keep it stable across restarts. " +
    `Generated admin password: ${generated}`
  );

  return generated;

})();

let recoveredAdminPassword = null;


/*
  All business data lives in Supabase.

  The old in-memory "temporary database" arrays
  (customers, sessions, applications, payments,
  support messages, followups) were removed: they
  lost data on every Railway restart and several of
  them backed endpoints that always returned empty
  results. Only the in-memory audit log cache stays,
  as a fallback for the durable audit_logs table.
*/

const auditLogs = [];

/*
  Short-lived cache for /api/admin/statistics.
  The handler pages through entire tables, which is
  far too heavy for a dashboard that polls it.
*/
let statisticsCache = null;

const STATISTICS_CACHE_MS = 30 * 1000;


/* =========================================
   HELPERS
========================================= */

function createToken() {

  return crypto
    .randomBytes(32)
    .toString("hex");

}


function createId(prefix) {

  return (
    prefix +
    "_" +
    Date.now() +
    "_" +
    Math.floor(Math.random() * 100000)
  );

}


/*
  Audit log persistence.

  Logs are always kept in memory (capped) so the API
  keeps working, and are additionally written to the
  Supabase `audit_logs` table when that table exists.
  If the table is missing, persistence switches itself
  off after the first failed insert instead of logging
  an error on every call.

  An audit trail stored only in process memory lost
  every credential Railway restarts — not acceptable
  for a financial API.
*/
let auditLogPersistence = "unknown";

const MAX_MEMORY_AUDIT_LOGS = 500;


function addAuditLog(
  user,
  action,
  status = "SUCCESS"
) {

  const log = {

    id:
      createId("AUDIT"),

    date:
      new Date().toISOString(),

    user,

    action,

    status

  };

  auditLogs.unshift(log);

  if (
    auditLogs.length >
    MAX_MEMORY_AUDIT_LOGS
  ) {
    auditLogs.length =
      MAX_MEMORY_AUDIT_LOGS;
  }


  if (
    auditLogPersistence !== "disabled"
  ) {

    /*
      Fire-and-forget: audit logging must never
      break the operation being logged.
    */
    supabase
      .from("audit_logs")
      .insert({
        id: log.id,
        date: log.date,
        user: log.user,
        action: log.action,
        status: log.status
      })
      .then(({ error }) => {

        if (!error) {
          auditLogPersistence =
            "supabase";
          return;
        }

        const missingTable =
          error.code === "42P01" ||
          error.code === "42703";

        if (missingTable) {
          auditLogPersistence =
            "disabled";

          console.warn(
            "AUDIT LOGS: Supabase table " +
            "'audit_logs' is missing or has " +
            "unexpected columns — audit logs are " +
            "kept in memory only. Create the table " +
            "to enable durable audit logging."
          );

          return;
        }

        console.error(
          "AUDIT LOG INSERT ERROR:",
          error.message
        );

      })
      .catch(error => {
        console.error(
          "AUDIT LOG INSERT ERROR:",
          error
        );
      });

  }

  return log;

}


/*
  addMonths() moved to ./lib/loanMath.js so it can be
  unit tested (January 31 + 1 month must not jump to
  March). Import at the top of this file.
*/





/* =========================================
   ADMIN PROFILE
========================================= */

app.get(
  "/api/admin/profile",
  authenticateAdmin,
  async (req, res) => {

    try {

      const admin =
        req.admin;

      return res.json({

        success: true,

        admin: {

          id:
            admin.id,

          full_name:
            admin.full_name ||
            admin.name ||
            "",

          email:
            admin.email ||
            "",

          role:
            admin.role ||
            "Administrator",

          phone:
            admin.phone ||
            "",

          photo:
            admin.photo ||
            "",

          status:
            admin.status ||
            "ACTIVE"

        }

      });

    } catch (error) {

      console.error(
        "Admin profile error:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "Unable to load administrator profile."

      });

    }

  }
);


/* =========================================
   HOME
========================================= */

app.get(
  "/",
  (req, res) => {

    res.json({

      success: true,

      message:
        "JAY C O B FINANCIAL SERVICES Backend is running",

      version:
        "3.0.0"

    });

  }
);


/* =========================================
   HEALTH CHECK
========================================= */

app.get(
  "/api/health",
  (req, res) => {

    res.json({

      success: true,

      status:
        "OK",

      message:
        "Server is healthy"

    });

  }
);


/* =========================================
   ADMIN API
========================================= */


/* =========================================
   ADMIN LOGIN
   REAL SUPABASE ADMIN
========================================= */

app.post(
  "/api/admin/login",

  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    name: "admin-login"
  }),

  async (req, res) => {

    try {

      const {
        email,
        password
      } = req.body;

      if (
        !email ||
        !password
      ) {

        return res.status(400).json({

          success: false,

          message:
            "Admin email and password are required."

        });

      }


      /* =====================================
         FIND ADMIN IN SUPABASE
      ===================================== */

      const {
        data: adminRecord,
        error: adminError
      } = await supabase
        .from("admins")
        .select(`
          id,
          full_name,
          email,
          role,
          phone,
          photo,
          is_active,
          is_verified,
          auth_user_id
        `)
        .ilike(
          "email",
          email.trim()
        )
        .maybeSingle();


      if (adminError) {

        console.error(
          "ADMIN LOOKUP ERROR:",
          adminError
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to verify administrator account.",


        });

      }


      if (!adminRecord) {

        return res.status(401).json({

          success: false,

          message:
            "Invalid admin email or password."

        });

      }


      /* =====================================
         CHECK ADMIN ACCOUNT STATUS
      ===================================== */

      if (
        adminRecord.is_active === false
      ) {

        return res.status(403).json({

          success: false,

          message:
            "This administrator account is inactive."

        });

      }


      /* =====================================
         CHECK PASSWORD

         The current system continues using
         the Railway ADMIN_PASSWORD variable.
      ===================================== */

      if (
        password !==
        (recoveredAdminPassword || ADMIN_PASSWORD)
      ) {

        return res.status(401).json({

          success: false,

          message:
            "Invalid admin email or password."

        });

      }


      /* =====================================
         CREATE ADMIN SESSION TOKEN
      ===================================== */

      const token =
        createToken();


      /* =====================================
         STORE REAL SUPABASE ADMIN ID
      ===================================== */

      const admin = {

        id:
          adminRecord.id,

        name:
          adminRecord.full_name,

        email:
          adminRecord.email,

        role:
          adminRecord.role || "ADMIN",

        phone:
          adminRecord.phone,

        photo:
          adminRecord.photo,

        is_verified:
          adminRecord.is_verified,

        auth_user_id:
          adminRecord.auth_user_id

      };


      /* =====================================
         SAVE ADMIN SESSION TO SUPABASE
      ===================================== */

      const now =
        new Date();

      const expiresAt =
        new Date(
          now.getTime() +
          (24 * 60 * 60 * 1000)
        );

      const ipAddress =
        req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
        req.socket?.remoteAddress ||
        "";

      const userAgent =
        req.headers["user-agent"] ||
        "";

      const deviceInfo =
        userAgent;


      const {
        error: sessionError
      } = await supabase
        .from("admin_sessions")
        .insert({

          admin_id:
            adminRecord.id,

          session_token:
            token,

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
            true

        });


      if (sessionError) {

        console.error(
          "ADMIN SESSION SAVE ERROR:",
          sessionError
        );

        evictAdminSession(token);

        return res.status(500).json({

          success: false,

          message:
            "Administrator session could not be created.",


        });

      }


      /*
        Cache the session only after it was
        successfully persisted, together with
        its expiry so the middleware can expire
        it without a database round-trip.
      */
      cacheAdminSession(
        token,
        admin,
        expiresAt
      );


      /* =====================================
         UPDATE LAST LOGIN
      ===================================== */

      await supabase
        .from("admins")
        .update({

          last_login:
            new Date().toISOString(),

          failed_attempts:
            0

        })
        .eq(
          "id",
          adminRecord.id
        );


      /* =====================================
         AUDIT LOG
      ===================================== */

      addAuditLog(
        adminRecord.email,
        "Administrator logged in"
      );


      /* =====================================
         RESPONSE
      ===================================== */

      res.json({

        success: true,

        message:
          "Administrator login successful.",

        token,

        admin

      });

    } catch (error) {

      console.error(
        "ADMIN LOGIN SERVER ERROR:",
        error
      );

      res.status(500).json({

        success: false,

        message:
          "Administrator login could not be completed.",


      });

    }

  }
);


/* =========================================
   ADMIN LOGOUT
========================================= */

app.post(
  "/api/admin/logout",

  authenticateAdmin,

  async (req, res) => {

    try {

      const { error } =
        await supabase
          .from("admin_sessions")
          .update({

            is_active:
              false,

            logged_out_at:
              new Date().toISOString(),

            last_activity:
              new Date().toISOString()

          })
          .eq(
            "session_token",
            req.adminToken
          );


      if (error) {

        console.error(
          "ADMIN LOGOUT SESSION ERROR:",
          error
        );

      }


      evictAdminSession(req.adminToken);


      addAuditLog(
        req.admin.email,
        "Administrator logged out"
      );


      res.json({

        success: true,

        message:
          "Administrator logged out successfully."

      });

    } catch (error) {

      console.error(
        "ADMIN LOGOUT ERROR:",
        error
      );

      res.status(500).json({

        success: false,

        message:
          "Administrator logout could not be completed."

      });

    }

  }
);


/* =========================================
   GET ALL CUSTOMERS
   REAL SUPABASE DATA
========================================= */

app.get(
  "/api/admin/customers",

  authenticateAdmin,

  async (req, res) => {

    try {

      const {
        data,
        error
      } = await supabase
        .from("customers")
        .select(`
          id,
          full_name,
          email,
          phone,
          created_at,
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
          updated_at,
          residential_address,
          next_of_kin,
          next_of_kin_home_address,
          next_of_kin_phone_number,
          auth_user_id
        `)
        .order(
          "created_at",
          {
            ascending: false
          }
        );

      if (error) {

        console.error(
          "ADMIN CUSTOMERS ERROR:",
          error
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to load customers from Supabase.",


        });

      }

      res.json({

        success: true,

        customers:
          data || []

      });

    } catch (error) {

      console.error(
        "ADMIN CUSTOMERS SERVER ERROR:",
        error
      );

      res.status(500).json({

        success: false,

        message:
          "Customers could not be loaded.",


      });

    }

  }
);

/* =========================================
   ADMIN REJECT WITHDRAWAL
========================================= */

app.put(
  "/api/admin/withdrawals/:id/reject",

  authenticateAdmin,

  async (req, res) => {

    try {

      const withdrawalId =
        req.params.id;

      const {
        rejection_reason
      } = req.body;


      /* ==============================
         VALIDATE REASON
      ============================== */

      if (
        !rejection_reason ||
        !String(rejection_reason).trim()
      ) {

        return res.status(400).json({

          success: false,

          message:
            "A rejection reason is required."

        });

      }


      /* ==============================
         GET WITHDRAWAL
      ============================== */

      const {
        data: withdrawal,
        error: withdrawalError
      } = await supabase

        .from("withdrawals")

        .select(`
          id,
          customer_id,
          amount,
          status
        `)

        .eq(
          "id",
          withdrawalId
        )

        .single();


      if (withdrawalError) {

        console.error(
          "ADMIN WITHDRAWAL LOOKUP ERROR:",
          withdrawalError
        );

        return res.status(404).json({

          success: false,

          message:
            "Withdrawal request not found."

        });

      }


      /* ==============================
         ONLY PENDING CAN BE REJECTED
      ============================== */

      if (
        String(withdrawal.status)
          .toLowerCase() !== "pending"
      ) {

        return res.status(400).json({

          success: false,

          message:
            "Only pending withdrawals can be rejected."

        });

      }


      /* ==============================
         UPDATE WITHDRAWAL
      ============================== */

      const {
        data: updatedWithdrawal,
        error: updateError
      } = await supabase

        .from("withdrawals")

        .update({

          status: "rejected",

          description:
            String(rejection_reason).trim(),

          processed_by:
            req.admin.id,

          processed_at:
            new Date().toISOString()

        })

        .eq(
          "id",
          withdrawalId
        )

        .select()

        .single();


      if (updateError) {

        console.error(
          "ADMIN WITHDRAWAL REJECTION ERROR:",
          updateError
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to reject withdrawal.",


        });

      }


      /* ==============================
         SUCCESS
      ============================== */

      return res.json({

        success: true,

        message:
          "Withdrawal request rejected successfully.",

        withdrawal:
          updatedWithdrawal

      });

    } catch (error) {

      console.error(
        "ADMIN WITHDRAWAL REJECT SERVER ERROR:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "Unable to reject withdrawal.",


      });

    }

  }
);

/* =========================================
   ADMIN APPROVE WITHDRAWAL
========================================= */

app.put(
  "/api/admin/withdrawals/:id/approve",

  authenticateAdmin,

  async (req, res) => {

    try {

      const withdrawalId =
        Number(req.params.id);

      const adminId =
        Number(req.admin?.id);


      /* ==============================
         VALIDATE WITHDRAWAL ID
      ============================== */

      if (
        !Number.isInteger(withdrawalId)
      ) {

        return res.status(400).json({

          success: false,

          message:
            "Invalid withdrawal ID."

        });

      }


      /* ==============================
         VALIDATE ADMIN ID
      ============================== */

      if (
        !Number.isInteger(adminId)
      ) {

        return res.status(401).json({

          success: false,

          message:
            "Invalid administrator session."

        });

      }


      /* ==============================
         APPROVE WITHDRAWAL
         ATOMIC SUPABASE RPC
      ============================== */

      const {
        data,
        error
      } = await supabase.rpc(

        "approve_customer_withdrawal",

        {
          p_withdrawal_id:
            withdrawalId,

          p_admin_id:
            adminId
        }

      );


      /* ==============================
         RPC ERROR
      ============================== */

      if (error) {

        console.error(

          "ADMIN WITHDRAWAL APPROVAL RPC ERROR:",

          error

        );

        return res.status(400).json({

          success: false,

          message:
            error.message ||
            "Unable to approve withdrawal.",


        });

      }

      
      /* ==============================
         CUSTOMER WITHDRAWAL NOTIFICATION
      ============================== */

      await notifyCustomer({

        customer_id:
          data?.customer_id,

        title:
          "Withdrawal Completed",

        message:
          `Your withdrawal of MWK ${Number(data?.amount || 0).toFixed(2)} has been completed successfully. Your new account balance is MWK ${Number(data?.balance_after || 0).toFixed(2)}. Reference: ${data?.reference_number || "N/A"}.`,

        type:
          "WITHDRAWAL",

        priority:
          "NORMAL",

        sms_required:
          true,

        reference_type:
          "withdrawal",

        reference_id:
          Number(data?.withdrawal_id),

        action:
          "VIEW_TRANSACTION"

      });


      /* ==============================
         SUCCESS
      ============================== */

      return res.json({

        success: true,

        message:
          "Withdrawal approved and completed successfully.",

        result:
          data

      });

    } catch (error) {

      console.error(

        "ADMIN WITHDRAWAL APPROVAL SERVER ERROR:",

        error

      );

      return res.status(500).json({

        success: false,

        message:
          "Unable to approve withdrawal.",


      });

    }

  }
);

/* =========================================
   GET ALL WITHDRAWALS
   REAL SUPABASE DATA
========================================= */

app.get(
  "/api/admin/withdrawals",

  authenticateAdmin,

  async (req, res) => {

    try {

      const {
        data,
        error
      } = await supabase
        .from("withdrawals")
        .select(`
          id,
          created_at,
          customer_id,
          account_id,
          amount,
          withdrawal_method,
          destination_number,
          reference_number,
          status,
          description,
          processed_by,
          processed_at
        `)
        .order(
          "created_at",
          {
            ascending: false
          }
        );

      if (error) {

        console.error(
          "ADMIN WITHDRAWALS ERROR:",
          error
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to load withdrawals from Supabase.",


        });

      }

      res.json({

        success: true,

        withdrawals:
          data || []

      });

    } catch (error) {

      console.error(
        "ADMIN WITHDRAWALS SERVER ERROR:",
        error
      );

      res.status(500).json({

        success: false,

        message:
          "Withdrawals could not be loaded.",


      });

    }

  }
);


/* =========================================
   GET ALL TRANSFERS
   REAL SUPABASE DATA
========================================= */

app.get(
  "/api/admin/transfers",

  authenticateAdmin,

  async (req, res) => {

    try {

      const {
        data,
        error
      } = await supabase
        .from("transfers")
        .select(`
          id,
          created_at,
          sender_customer_id,
          sender_account_id,
          recipient_customer_id,
          recipient_account_id,
          amount,
          reference_number,
          status,
          description,
          processed_at,
          processed_by
        `)
        .order(
          "created_at",
          {
            ascending: false
          }
        );

      if (error) {

        console.error(
          "ADMIN TRANSFERS ERROR:",
          error
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to load transfers from Supabase.",


        });

      }

      res.json({

        success: true,

        transfers:
          data || []

      });

    } catch (error) {

      console.error(
        "ADMIN TRANSFERS SERVER ERROR:",
        error
      );

      res.status(500).json({

        success: false,

        message:
          "Transfers could not be loaded.",


      });

    }

  }
);

/* =========================================
   GET ALL LOAN APPLICATIONS
   REAL SUPABASE DATA
========================================= */

app.get(
  "/api/admin/applications",

  authenticateAdmin,

  requirePermission("loan_applications.view"),

  async (req, res) => {

    try {

      const {
        data,
        error
      } = await supabase
        .from("loan_applications")
        .select(`
          id,
          customer_id,
          loan_type,
          amount,
          duration_months,
          purpose,
          status,
          created_at,
          applicant_name,
          phone,
          email,
          residential_address,
          employment_status,
          monthly_income,
          business_name,
          business_address,
          business_type,
          monthly_business_income,
          interest_rate,
          reviewed_at,
          reviewed_by,
          rejection_reason,
          notes
        `)
        .order(
          "created_at",
          {
            ascending: false
          }
        );

      if (error) {

        console.error(
          "ADMIN LOAN APPLICATIONS ERROR:",
          error
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to load loan applications from Supabase.",


        });

      }

      res.json({

        success: true,

        applications:
          data || []

      });

    } catch (error) {

      console.error(
        "ADMIN LOAN APPLICATIONS SERVER ERROR:",
        error
      );

      res.status(500).json({

        success: false,

        message:
          "Loan applications could not be loaded.",


      });

    }

  }
);


/* =========================================
   GET SINGLE ADMIN APPLICATION
========================================= */

app.get(
  "/api/admin/applications/:id",

  authenticateAdmin,

  async (req, res) => {

    try {

      const {
        data,
        error
      } = await supabase
        .from("loan_applications")
        .select("*")
        .eq(
          "id",
          req.params.id
        )
        .maybeSingle();

      if (error) {

        console.error(
          "GET SINGLE ADMIN APPLICATION ERROR:",
          error
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to load loan application.",


        });

      }

      if (!data) {

        return res.status(404).json({

          success: false,

          message:
            "Loan application not found."

        });

      }

      return res.json({

        success: true,

        application:
          data

      });

    } catch (error) {

      console.error(
        "GET SINGLE ADMIN APPLICATION SERVER ERROR:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "Loan application could not be loaded.",


      });

    }

  }
);


/* =========================================
   UPDATE LOAN APPLICATION STATUS

   REAL SUPABASE DATA

   APPROVED:
   1. Calculate flat monthly interest
   2. Create loans record
   3. Create loan_schedules records
   4. Mark application APPROVED

   REJECTED / OTHER:
   Update application only
========================================= */

app.put(
  "/api/admin/applications/:id/status",

  authenticateAdmin,

  async (req, res) => {

    try {

      const {
        status,
        rejection_reason,
        notes
      } = req.body;


      /* =====================================
         VALIDATE STATUS
      ===================================== */

      const allowedStatuses = [
        "PENDING",
        "UNDER REVIEW",
        "APPROVED",
        "REJECTED"
      ];

      if (!status) {

        return res.status(400).json({

          success: false,

          message:
            "Loan status is required."

        });

      }

      const normalizedStatus =
        String(status)
          .trim()
          .toUpperCase();

      if (
        !allowedStatuses.includes(
          normalizedStatus
        )
      ) {

        return res.status(400).json({

          success: false,

          message:
            "Invalid loan status."

        });

      }


      /* =====================================
         REJECTION REASON
      ===================================== */

      if (
        normalizedStatus === "REJECTED" &&
        !String(
          rejection_reason || ""
        ).trim()
      ) {

        return res.status(400).json({

          success: false,

          message:
            "A rejection reason is required when rejecting an application."

        });

      }


      /* =====================================
         FIND APPLICATION IN SUPABASE
      ===================================== */

      const {
        data: existingApplication,
        error: findError
      } = await supabase
        .from("loan_applications")
        .select("*")
        .eq(
          "id",
          req.params.id
        )
        .maybeSingle();

      if (findError) {

        console.error(
          "FIND LOAN APPLICATION ERROR:",
          findError
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to find the loan application.",


        });

      }

      if (!existingApplication) {

        return res.status(404).json({

          success: false,

          message:
            "Loan application not found."

        });

      }


      const oldStatus =
        existingApplication.status;


      /* =====================================
         STATE GUARD / IDEMPOTENCY
      =====================================

        An application that is already APPROVED must
        never be approved a second time: re-approval
        used to re-run the whole flow (fresh
        notifications, audit entries and reviewed_at
        resets) while the UI kept offering the button.
      */
      if (
        String(oldStatus || "")
          .trim()
          .toUpperCase() === "APPROVED"
      ) {

        if (normalizedStatus === "APPROVED") {

          const { data: approvedLoan } =
            await supabase
              .from("loans")
              .select(
                "id, loan_status, total_amount, due_date"
              )
              .eq(
                "customer_id",
                existingApplication.customer_id
              )
              .eq(
                "loan_amount",
                Number(existingApplication.amount)
              )
              .eq(
                "application_date",
                existingApplication.created_at
              )
              .limit(1)
              .maybeSingle();


          return res.json({
            success: true,
            already_approved: true,
            message:
              "This loan application has already been approved.",
            application: existingApplication,
            loan: approvedLoan || null
          });

        }


        return res.status(409).json({
          success: false,
          message:
            "This application is already approved and its loan exists — its status cannot be changed."
        });

      }


      /* =====================================
         NON-APPROVAL STATUS
      ===================================== */

      if (
        normalizedStatus !== "APPROVED"
      ) {

        const updateData = {

          status:
            normalizedStatus,

          reviewed_at:
            new Date().toISOString(),

          reviewed_by:
            req.admin.id

        };


        if (
          normalizedStatus === "REJECTED"
        ) {

          updateData.rejection_reason =
            String(
              rejection_reason || ""
            ).trim();

        } else {

          updateData.rejection_reason =
            null;

        }


        if (
          notes !== undefined
        ) {

          updateData.notes =
            notes;

        }


        const {
          data: updatedApplication,
          error: updateError
        } = await supabase
          .from("loan_applications")
          .update(
            updateData
          )
          .eq(
            "id",
            req.params.id
          )
          .select()
          .single();


        if (updateError) {

          console.error(
            "UPDATE LOAN APPLICATION ERROR:",
            updateError
          );

          return res.status(500).json({

            success: false,

            message:
              "Unable to update loan application status.",


          });

        }


        addAuditLog(

          req.admin.email,

          "Loan application " +
          req.params.id +
          " changed from " +
          oldStatus +
          " to " +
          normalizedStatus

        );


        return res.json({

          success: true,

          message:
            "Loan application status updated successfully.",

          application:
            updatedApplication

        });

      }


      /* =====================================
         APPROVED LOAN VALIDATION
      ===================================== */

      const principal =
        Number(
          existingApplication.amount
        );

      const duration =
        Number(
          existingApplication.duration_months
        );


      /*
 * Admin must provide the interest rate
 * when approving the loan.
 */

const interestRate =
  Number(
    req.body.interest_rate
  );

if (
  !Number.isFinite(interestRate) ||
  interestRate < 0
) {

  return res.status(400).json({

    success: false,

    message:
      "A valid interest rate is required for loan approval."

  });

}


      if (
        !Number.isFinite(principal) ||
        principal <= 0
      ) {

        return res.status(400).json({

          success: false,

          message:
            "Invalid loan amount."

        });

      }


      if (
        !Number.isFinite(duration) ||
        duration <= 0 ||
        !Number.isInteger(duration)
      ) {

        return res.status(400).json({

          success: false,

          message:
            "Invalid loan duration."

        });

      }


      /* =====================================
         FLAT MONTHLY INTEREST
         
         Total Interest =
         Principal × Rate × Months

         Total Amount =
         Principal + Total Interest
      ===================================== */

      const {
        totalInterest,
        totalAmount: roundedTotalAmount,
        monthlyInstallment
      } = computeLoanTotals(
        principal,
        interestRate,
        duration
      );


      /* =====================================
         APPROVAL DATE
      ===================================== */

      const approvalDate =
        new Date();


      /* =====================================
         FINAL DUE DATE
      ===================================== */

      const finalDueDate =
        addMonths(
          approvalDate,
          duration
        );


      /* =====================================
         CHECK FOR EXISTING LOAN
         
         Because the loans table does not have
         application_id, we identify the loan
         using customer + application date +
         loan amount.
      ===================================== */

      const {
        data: existingLoans,
        error: existingLoanError
      } = await supabase
        .from("loans")
        .select(`
          id,
          customer_id,
          loan_amount,
          loan_status,
          application_date,
          interest_rate,
          total_amount,
          amount_paid,
          remaining_balance,
          approval_date,
          due_date,
          approved_by,
          purpose
        `)
        .eq(
          "customer_id",
          existingApplication.customer_id
        )
        .eq(
          "loan_amount",
          principal
        )
        .eq(
          "application_date",
          existingApplication.created_at
        )
        .limit(1);


      if (existingLoanError) {

        console.error(
          "CHECK EXISTING LOAN ERROR:",
          existingLoanError
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to check whether the loan already exists.",


        });

      }


      let loan =
        existingLoans &&
        existingLoans.length > 0
          ? existingLoans[0]
          : null;

      /*
        Records created during THIS request, so a later
        failure can be rolled back instead of leaving a
        half-created loan behind.
      */
      let createdLoanHere = false;
      let createdSchedulesHere = false;


      /* =====================================
         CREATE LOAN RECORD
      ===================================== */

      if (!loan) {

        const {
          data: newLoan,
          error: loanError
        } = await supabase
          .from("loans")
          .insert({

            customer_id:
              existingApplication.customer_id,

            loan_amount:
              principal,

            interest_rate:
              interestRate,

            total_amount:
              roundedTotalAmount,

            amount_paid:
              0,

            remaining_balance:
              roundedTotalAmount,

            loan_status:
              "APPROVED",

            application_date:
              existingApplication.created_at,

            approval_date:
              approvalDate.toISOString(),

            due_date:
              finalDueDate.toISOString(),

            approved_by:
              req.admin.id,

            purpose:
              existingApplication.purpose ||
              null

          })
          .select()
          .single();


        if (loanError) {

          console.error(
            "CREATE LOAN ERROR:",
            loanError
          );

          return res.status(500).json({

            success: false,

            message:
              "Loan application could not be approved because the loan record could not be created.",


          });

        }


        loan =
          newLoan;

        createdLoanHere =
          true;

      } else {

        console.log(
          "Loan already exists:",
          loan.id
        );

      }


      /* =====================================
         CHECK EXISTING SCHEDULES
      ===================================== */

      const {
        data: existingSchedules,
        error: scheduleCheckError
      } = await supabase
        .from("loan_schedules")
        .select(`
          id,
          installment_number,
          amount_due
        `)
        .eq(
          "loan_id",
          loan.id
        )
        .order(
          "installment_number",
          {
            ascending: true
          }
        );


      if (scheduleCheckError) {

        console.error(
          "CHECK SCHEDULE ERROR:",
          scheduleCheckError
        );

        return res.status(500).json({

          success: false,

          message:
            "Loan was created, but repayment schedules could not be checked.",


          loan_id:
            loan.id

        });

      }


      /* =====================================
         CREATE REPAYMENT SCHEDULES
      ===================================== */

      if (
        !existingSchedules ||
        existingSchedules.length === 0
      ) {

        const schedules = [];

        /*
          Per-installment amounts come from the tested
          loanMath helper, so the final installment
          always absorbs the rounding remainder and the
          rows sum exactly to the loan total.
        */
        const scheduleAmounts =
          computeScheduleAmounts(
            roundedTotalAmount,
            duration
          );


        for (
          let installmentNumber = 1;
          installmentNumber <= duration;
          installmentNumber++
        ) {

          const dueDate =
            addMonths(
              approvalDate,
              installmentNumber
            );


          const amountDue =
            scheduleAmounts[
              installmentNumber - 1
            ];


          schedules.push({

            loan_id:
              loan.id,

            customer_id:
              existingApplication.customer_id,

            installment_number:
              installmentNumber,

            due_date:
              dueDate.toISOString(),

            amount_due:
              amountDue,

            amount_paid:
              0,

            remaining_amount:
              amountDue,

            status:
              "PENDING",

            paid_date:
              null

          });

        }


        const {
          error: scheduleInsertError
        } = await supabase
          .from("loan_schedules")
          .insert(
            schedules
          );


        if (scheduleInsertError) {

          console.error(
            "CREATE REPAYMENT SCHEDULE ERROR:",
            scheduleInsertError
          );

          /*
            Compensating rollback: if this request created
            the loan, delete it again so we never leave a
            loan record without a repayment schedule.
          */
          if (createdLoanHere) {

            const { error: rollbackError } =
              await supabase
                .from("loans")
                .delete()
                .eq("id", loan.id);

            if (rollbackError) {
              console.error(
                "LOAN ROLLBACK ERROR:",
                rollbackError
              );
            }

          }

          return res.status(500).json({

            success: false,

            message:
              "Loan was created, but repayment schedules could not be created.",


            loan_id:
              loan.id

          });

        }

        createdSchedulesHere =
          true;

      } else {

        console.log(
          "Repayment schedules already exist for loan:",
          loan.id
        );

      }


      /* =====================================
         UPDATE APPLICATION TO APPROVED
      ===================================== */

      const approvalUpdate = {

  status:
    "APPROVED",

  interest_rate:
    interestRate,

  reviewed_at:
    approvalDate.toISOString(),

  reviewed_by:
    req.admin.id,

  rejection_reason:
    null

};


      if (
        notes !== undefined
      ) {

        approvalUpdate.notes =
          notes;

      }


      const {
        data: updatedApplication,
        error: applicationUpdateError
      } = await supabase
        .from("loan_applications")
        .update(
          approvalUpdate
        )
        .eq(
          "id",
          req.params.id
        )
        .select()
        .single();


      if (applicationUpdateError) {

        console.error(
          "UPDATE APPROVED APPLICATION ERROR:",
          applicationUpdateError
        );

        /*
          Compensating rollback: remove everything this
          request created so the application stays
          PENDING and the approval can be retried
          without duplicating loans or schedules.
        */
        if (createdSchedulesHere) {

          const { error: rollbackSchedulesError } =
            await supabase
              .from("loan_schedules")
              .delete()
              .eq("loan_id", loan.id);

          if (rollbackSchedulesError) {
            console.error(
              "SCHEDULE ROLLBACK ERROR:",
              rollbackSchedulesError
            );
          }

        }

        if (createdLoanHere) {

          const { error: rollbackLoanError } =
            await supabase
              .from("loans")
              .delete()
              .eq("id", loan.id);

          if (rollbackLoanError) {
            console.error(
              "LOAN ROLLBACK ERROR:",
              rollbackLoanError
            );
          }

        }

        return res.status(500).json({

          success: false,

          message:
            "Loan and repayment schedules were created, but the application status could not be updated.",


          loan_id:
            loan.id

        });

      }

      /* =====================================
   CUSTOMER LOAN APPROVAL NOTIFICATION
===================================== */

try {

  /* GET REPAYMENT SCHEDULE DATES */

  const {
    data: notificationSchedules,
    error: notificationScheduleError
  } = await supabase
    .from("loan_schedules")
    .select(`
      installment_number,
      due_date,
      amount_due
    `)
    .eq(
      "loan_id",
      loan.id
    )
    .order(
      "installment_number",
      {
        ascending: true
      }
    );


  if (notificationScheduleError) {

    console.error(
      "LOAN NOTIFICATION SCHEDULE ERROR:",
      notificationScheduleError
    );

  }


    /* FORMAT PAYMENT SCHEDULE */

  const paymentSchedule =
    (notificationSchedules || [])
      .map(
        schedule => {

          const paymentDate =
            new Date(
              schedule.due_date
            ).toLocaleDateString(
              "en-GB",
              {
                day: "2-digit",
                month: "short",
                year: "numeric"
              }
            );

          const paymentAmount =
            Number(
              schedule.amount_due || 0
            ).toLocaleString(
              "en-US",
              {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
              }
            );

          return (
            "\n" +
            "• " +
            paymentDate +
            " — MWK " +
            paymentAmount
          );

        }
      )
      .join("");


  /* CREATE CUSTOMER NOTIFICATION */

  const notificationResult =
    await createNotification({

      customer_id:
        existingApplication.customer_id,

      admin_id:
        req.admin.id,

      title:
        "🎉 Loan Approved",

      message:
        "Your loan application has been approved.\n\n" +

        "Loan Amount: MWK " +
        principal.toLocaleString(
          "en-US",
          {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
          }
        ) +

        "\nInterest Rate: " +
        interestRate +
        "% per month" +

        "\nDuration: " +
        duration +
        " month" +
        (
          duration === 1
            ? ""
            : "s"
        ) +

        "\nTotal Repayment: MWK " +
        roundedTotalAmount.toLocaleString(
          "en-US",
          {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
          }
        ) +

        "\nMonthly Payment: MWK " +
        monthlyInstallment.toLocaleString(
          "en-US",
          {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
          }
        ) +

        "\nPayment Schedule:" +
(
  paymentSchedule ||
  "\nSee your loan repayment schedule."
),

      type:
        "LOAN_APPROVED",

      is_read:
        false,

      priority:
        "HIGH",

      sms_required:
        false,

      reference_type:
        "LOAN_APPLICATION",

      reference_id:
        existingApplication.id,

      action:
        "VIEW_LOAN",

      created_by:
    req.admin.id

    });


  if (!notificationResult.success) {

    console.error(
      "LOAN APPROVAL NOTIFICATION FAILED:",
      notificationResult.error
    );

  } else {

    console.log(
      "LOAN APPROVAL NOTIFICATION CREATED:",
      notificationResult.notification.id
    );

  }

} catch (notificationError) {

  /*
   * Notification failure must NOT cancel
   * an already successful loan approval.
   */

  console.error(
    "LOAN APPROVAL NOTIFICATION ERROR:",
    notificationError
  );

}


      /* =====================================
         AUDIT LOG
      ===================================== */

      addAuditLog(

        req.admin.email,

        "Loan application " +
        req.params.id +
        " changed from " +
        oldStatus +
        " to APPROVED. Loan ID: " +
        loan.id +
        ". Repayment schedule created."

      );


      /* =====================================
         SUCCESS RESPONSE
      ===================================== */

      return res.json({

        success:
          true,

        message:
          "Loan approved and repayment schedule created successfully.",

        application:
          updatedApplication,

        loan:
          loan,

        repayment_summary: {

          duration_months:
            duration,

          interest_rate:
            interestRate,

          total_interest:
            Number(
              totalInterest.toFixed(2)
            ),

          total_amount:
            roundedTotalAmount,

          monthly_installment:
            Number(
              monthlyInstallment.toFixed(2)
            )

        }

      });

    } catch (error) {

      console.error(
        "ADMIN LOAN APPROVAL SERVER ERROR:",
        error
      );

      return res.status(500).json({

        success:
          false,

        message:
          "Loan application approval could not be completed.",


      });

    }

  }
);


/* =========================================
   ADMIN STATISTICS — SUPABASE
========================================= */

/* =========================================================
   PERIOD BREAKDOWNS — daily / weekly / monthly / annual
   ---------------------------------------------------------
   Built from the rows already loaded for /admin/statistics,
   so the Reports Center gets every breakdown without extra
   database round-trips.

   Dates are bucketed in the business timezone (default
   Africa/Blantyre, override with STATISTICS_TIMEZONE) so a
   payment made just after midnight lands on the right day.
========================================================= */

function buildPeriodBreakdown({

  customers: customersData = [],

  applications: applicationsData = [],

  loans: loansData = [],

  repayments: repaymentsData = [],

  deposits: depositsData = [],

  withdrawals: withdrawalsData = [],

  now = new Date()

} = {}) {

  const businessTimezone =

    process.env.STATISTICS_TIMEZONE ||

    "Africa/Blantyre";


  /* ---------- helpers ---------- */

  const number =

    value =>

      Number(value || 0);


  const status =

    value =>

      String(value || "")

        .trim()

        .toLowerCase();


  const pad =

    value =>

      String(value).padStart(2, "0");


  /* ---------- timezone-aware parts ---------- */

  const partsFormatter =

    new Intl.DateTimeFormat(

      "en-GB",

      {

        timeZone: businessTimezone,

        year: "numeric",

        month: "2-digit",

        day: "2-digit"

      }

    );


  const partsOf = date => {

    const parts =

      partsFormatter.formatToParts(date);

    const find = type =>

      Number(

        parts.find(item => item.type === type)?.value

      );


    return {

      year: find("year"),

      month: find("month"),

      day: find("day")

    };

  };


  /* ---------- date keys ---------- */

  const dayKey = date => {

    const { year, month, day } = partsOf(date);

    return `${year}-${pad(month)}-${pad(day)}`;

  };


  /* ISO week — Monday based */

  const weekKey = date => {

    const { year, month, day } = partsOf(date);

    const utc =

      new Date(

        Date.UTC(year, month - 1, day)

      );

    const weekday =

      (utc.getUTCDay() + 6) % 7;

    utc.setUTCDate(

      utc.getUTCDate() - weekday

    );

    return dayKey(

      new Date(

        Date.UTC(

          utc.getUTCFullYear(),

          utc.getUTCMonth(),

          utc.getUTCDate(),

          12

        )

      )

    );

  };


  const monthKey = date => {

    const { year, month } = partsOf(date);

    return `${year}-${pad(month)}`;

  };


  const yearKey = date =>

    String(partsOf(date).year);


  /* ---------- labels ---------- */

  const MONTHS_SHORT = [

    "Jan", "Feb", "Mar", "Apr", "May", "Jun",

    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"

  ];


  const labelFor = {

    daily: key => {

      const [year, month, day] = key.split("-").map(Number);

      return `${day} ${MONTHS_SHORT[month - 1]} ${year}`;

    },

    weekly: key => {

      const [year, month, day] = key.split("-").map(Number);

      return `Wk of ${day} ${MONTHS_SHORT[month - 1]} ${year}`;

    },

    monthly: key => {

      const [year, month] = key.split("-").map(Number);

      return `${MONTHS_SHORT[month - 1]} ${year}`;

    },

    annual: key => key

  };


  /* ---------- bucket store ---------- */

  const blankBucket = key => ({

    key,

    label: "",

    customers: 0,

    applications: 0,

    disbursements: 0,

    disbursementsAmount: 0,

    activeLoans: 0,

    repayments: 0,

    repaymentsAmount: 0,

    deposits: 0,

    depositsAmount: 0,

    withdrawals: 0,

    withdrawalsAmount: 0

  });


  const store = {

    daily: new Map(),

    weekly: new Map(),

    monthly: new Map(),

    annual: new Map()

  };


  const add = (period, rawDate, field, amountField, amount) => {

    if (!rawDate) {

      return;

    }


    const date =

      rawDate instanceof Date

        ? rawDate

        : new Date(rawDate);


    if (Number.isNaN(date.getTime())) {

      return;

    }


    let key;

    if (period === "daily") key = dayKey(date);

    else if (period === "weekly") key = weekKey(date);

    else if (period === "monthly") key = monthKey(date);

    else key = yearKey(date);


    if (!store[period].has(key)) {

      store[period].set(key, blankBucket(key));

    }


    const bucket = store[period].get(key);

    bucket[field] += 1;

    if (amountField) {

      bucket[amountField] += number(amount);

    }

  };


  /* ---------- feed the buckets ---------- */

  const DISBURSED_STATUSES = [

    "active",

    "disbursed",

    "running",

    "completed",

    "paid",

    "closed"

  ];


  const fill = (period, from, to) => {

    customersData.forEach(customer =>

      add(period, customer.created_at, "customers")

    );


    applicationsData.forEach(application =>

      add(period, application.created_at, "applications")

    );


    loansData.forEach(loan => {

      if (

        !DISBURSED_STATUSES.includes(

          status(loan.loan_status)

        )

      ) {

        return;

      }


      add(

        period,

        loan.approval_date || loan.application_date || loan.created_at,

        "disbursements",

        "disbursementsAmount",

        loan.loan_amount

      );

    });


    repaymentsData.forEach(repayment =>

      add(

        period,

        repayment.payment_date || repayment.created_at,

        "repayments",

        "repaymentsAmount",

        repayment.amount

      )

    );


    depositsData.forEach(deposit =>

      add(

        period,

        deposit.created_at,

        "deposits",

        "depositsAmount",

        deposit.amount

      )

    );


    withdrawalsData.forEach(withdrawal =>

      add(

        period,

        withdrawal.created_at,

        "withdrawals",

        "withdrawalsAmount",

        withdrawal.amount

      )

    );


    /* active loans are evaluated as at the end of the bucket */

    loansData.forEach(loan => {

      if (

        !["active", "disbursed", "running"].includes(

          status(loan.loan_status)

        )

      ) {

        return;

      }


      const startValue =

        loan.approval_date || loan.application_date || loan.created_at;

      if (!startValue) {

        return;

      }

      const start =

        new Date(startValue);

      if (Number.isNaN(start.getTime())) {

        return;

      }


      /* every bucket from the loan start to right now counts */

      const cursor =

        new Date(start.getTime());

      const end =

        new Date(now.getTime());

      let guard = 0;

      while (cursor <= end && guard < 800) {

        const key =

          period === "daily"

            ? dayKey(cursor)

            : period === "weekly"

              ? weekKey(cursor)

              : period === "monthly"

                ? monthKey(cursor)

                : yearKey(cursor);


        if (!store[period].has(key)) {

          store[period].set(key, blankBucket(key));

        }

        store[period].get(key).activeLoans += 1;


        if (period === "daily") cursor.setDate(cursor.getDate() + 1);

        else if (period === "weekly") cursor.setDate(cursor.getDate() + 7);

        else if (period === "monthly") cursor.setMonth(cursor.getMonth() + 1);

        else cursor.setFullYear(cursor.getFullYear() + 1);

        guard += 1;

      }

    });

  };


  ["daily", "weekly", "monthly", "annual"].forEach(period =>

    fill(period)

  );


  /* ---------- period counts ---------- */

  const MS = {

    day: 86400000,

    week: 7 * 86400000

  };


  const todayKey = dayKey(now);

  const thisWeekKey = weekKey(now);

  const thisMonthKey = monthKey(now);

  const thisYearKey = yearKey(now);


  const yesterdayKey = dayKey(

    new Date(now.getTime() - MS.day)

  );

  const lastWeekKey = weekKey(

    new Date(now.getTime() - MS.week)

  );


  const previousMonthDate =

    new Date(

      Number(thisYearKey),

      Number(thisMonthKey.slice(5, 7)) - 1,

      1

    );

  previousMonthDate.setMonth(

    previousMonthDate.getMonth() - 1

  );

  const lastMonthKey =

    `${previousMonthDate.getFullYear()}-${pad(previousMonthDate.getMonth() + 1)}`;


  const lastYearKey = String(Number(thisYearKey) - 1);


  /* ---------- finalise ---------- */

  const finalise = (period, limit) => {

    const rows =

      [...store[period].values()]

        .map(bucket => ({

          ...bucket,

          label: labelFor[period](bucket.key)

        }))

        .sort((a, b) => (a.key < b.key ? 1 : -1));


    const shown = limit ? rows.slice(0, limit) : rows;

    const cumulative = cumulativeCustomers(shown, period);

    return shown.map(row => ({

      ...row,

      customersToDate:

        cumulative.get(row.key) ?? row.customers

    }));

  };


  /* the bucket key for any date, in the given period */

  const keyOf = (period, date) =>

    period === "daily"

      ? dayKey(date)

      : period === "weekly"

        ? weekKey(date)

        : period === "monthly"

          ? monthKey(date)

          : yearKey(date);


  /* customers registered up to the end of each bucket */

  const cumulativeCustomers = (rows, period) => {

    const sorted = [...rows].sort((a, b) => (a.key < b.key ? -1 : 1));

    const map = new Map();

    const firstKey = sorted.length ? sorted[0].key : null;

    let running = 0;

    if (firstKey) {

      running =

        customersData.filter(customer => {

          if (!customer.created_at) {

            return false;

          }

          const date = new Date(customer.created_at);

          if (Number.isNaN(date.getTime())) {

            return false;

          }

          return keyOf(period, date) < firstKey;

        }).length;

    }

    sorted.forEach(row => {

      running += row.customers;

      map.set(row.key, running);

    });

    return map;

  };


  const totalsOf = rows =>

    rows.reduce(

      (totals, row) => ({

        customers: totals.customers + row.customers,

        applications: totals.applications + row.applications,

        disbursements: totals.disbursements + row.disbursements,

        activeLoans: Math.max(totals.activeLoans, row.activeLoans),

        disbursementsAmount:

          totals.disbursementsAmount + row.disbursementsAmount,

        repayments: totals.repayments + row.repayments,

        repaymentsAmount:

          totals.repaymentsAmount + row.repaymentsAmount,

        deposits: totals.deposits + row.deposits,

        depositsAmount:

          totals.depositsAmount + row.depositsAmount,

        withdrawals: totals.withdrawals + row.withdrawals,

        withdrawalsAmount:

          totals.withdrawalsAmount + row.withdrawalsAmount

      }),

      blankBucket("total")

    );


  const totals = {

    daily: totalsOf(finalise("daily")),

    weekly: totalsOf(finalise("weekly")),

    monthly: totalsOf(finalise("monthly")),

    annual: totalsOf(finalise("annual"))

  };


  /* ---------- current periods (for the summary strip) ---------- */

  const withLabel = (period, key, fallback) => {

    const bucket =

      store[period].get(key) || blankBucket(key);

    return {

      ...blankBucket(key),

      ...bucket,

      label: labelFor[period](key),

      periodLabel:

        fallback || labelFor[period](key)

    };

  };


  const current = {

    daily: withLabel("daily", todayKey, "Today"),

    yesterday: withLabel("daily", yesterdayKey, "Yesterday"),

    weekly: withLabel("weekly", thisWeekKey, "This week"),

    lastWeek: withLabel("weekly", lastWeekKey, "Last week"),

    monthly: withLabel("monthly", thisMonthKey, "This month"),

    lastMonth: withLabel("monthly", lastMonthKey, "Last month"),

    annual: withLabel("annual", thisYearKey, "This year"),

    lastYear: withLabel("annual", lastYearKey, "Last year")

  };


  return {

    generatedAt: now.toISOString(),

    timezone: businessTimezone,

    today: todayKey,

    thisWeek: thisWeekKey,

    thisMonth: thisMonthKey,

    thisYear: thisYearKey,

    current,

    totals,

    breakdowns: {

      daily: finalise("daily", 30),

      weekly: finalise("weekly", 26),

      monthly: finalise("monthly", 24),

      annual: finalise("annual", 10)

    }

  };

}


app.get(
  "/api/admin/statistics",
  authenticateAdmin,
  async (req, res) => {

    try {

      /*
        Serve cached statistics for 30 seconds so a
        polling dashboard does not re-scan every table
        on each refresh.
      */
      if (
        statisticsCache &&
        (Date.now() - statisticsCache.at) <
          STATISTICS_CACHE_MS
      ) {
        return res.json(
          statisticsCache.body
        );
      }

      /*
       * Fetch all rows in batches so statistics
       * are not limited by Supabase's default
       * 1,000-row response limit.
       */

      const fetchAllRows =
        async (
          table,
          columns
        ) => {

          const allRows = [];

          const pageSize =
            1000;

          let from =
            0;


          while (true) {

            const {
              data,
              error
            } = await supabase
              .from(table)
              .select(columns)
              .order("created_at", { ascending: true })
              .range(
                from,
                from + pageSize - 1
              );


            if (error) {

              throw new Error(
                `${table}: ${error.message}`
              );

            }


            if (
              !data ||
              data.length === 0
            ) {

              break;

            }


            allRows.push(
              ...data
            );


            if (
              data.length < pageSize
            ) {

              break;

            }


            from +=
              pageSize;

          }


          return allRows;

        };


      /* =====================================
         LOAD STATISTICS DATA
      ===================================== */

      const [
  customersData,
  adminsData,
  applicationsData,
  loansData,
  schedulesData,
  repaymentsData,
  depositsData,
  withdrawalsData,
  transfersData,
  feesData,
  interestData
] = await Promise.all([

        fetchAllRows(
          "customers",
          "id,created_at,balance,account_status,is_verified,failed_attempts,locked_until"
        ),

        fetchAllRows(
          "admins",
          "id,created_at,is_active,is_verified,failed_attempts,locked_until,last_login"
        ),

        fetchAllRows(
          "loan_applications",
          "id,customer_id,loan_type,amount,status,created_at,interest_rate"
        ),

        fetchAllRows(
          "loans",
          "id,customer_id,created_at,loan_amount,interest_rate,total_amount,amount_paid,remaining_balance,loan_status,application_date,approval_date,due_date"
        ),

        fetchAllRows(
          "loan_schedules",
          "id,created_at,loan_id,customer_id,installment_number,due_date,amount_due,amount_paid,remaining_amount,status,paid_date"
        ),

        fetchAllRows(
          "repayments",
          "id,created_at,loan_id,customer_id,amount,status,payment_date"
        ),

        fetchAllRows(
          "deposits",
          "id,created_at,customer_id,amount,status"
        ),

        fetchAllRows(
          "withdrawals",
          "id,created_at,customer_id,amount,status"
        ),

                fetchAllRows(
          "transfers",
          "id,created_at,sender_customer_id,amount,status"
        ).catch(
          error => {

            console.error(
              "ADMIN STATISTICS TRANSFERS ERROR:",
              error
            );

            return [];

          }
        ),

        fetchAllRows(
          "fees",
          "id,created_at,customer_id,loan_id,amount,status"
        ),

         fetchAllRows(
          "interest_records",
          "id,created_at,loan_id,customer_id,interest_amount,status"
        ).catch(
          error => {

            console.error(
              "ADMIN STATISTICS INTEREST ERROR:",
              error
            );

            return [];

          }
        )

      ]);


      /* =====================================
         HELPER FUNCTIONS
      ===================================== */

      const money =
        value =>
          Number(
            value || 0
          );


      const normalize =
        value =>
          String(
            value || ""
          )
            .trim()
            .toLowerCase();


      const isStatus =
        (
          row,
          ...statuses
        ) => {

          const status =
            normalize(
              row.status
            );

          return statuses.some(
            item =>
              status ===
              normalize(item)
          );

        };


      const isLoanStatus =
        (
          row,
          ...statuses
        ) => {

          const status =
            normalize(
              row.loan_status
            );

          return statuses.some(
            item =>
              status ===
              normalize(item)
          );

        };


      const startOfMonth =
        new Date();

      startOfMonth.setDate(1);
      startOfMonth.setHours(
        0,
        0,
        0,
        0
      );


      const isThisMonth =
        date => {

          if (!date) {
            return false;
          }

          const value =
            new Date(date);

          return value >=
            startOfMonth;

        };


      /* =====================================
         CUSTOMER STATISTICS
      ===================================== */

      const totalCustomerBalance =
        customersData.reduce(
          (
            sum,
            customer
          ) =>
            sum +
            money(
              customer.balance
            ),
          0
        );


      const activeCustomers =
        customersData.filter(
          customer =>
            normalize(
              customer.account_status
            ) === "active"
        ).length;


      const verifiedCustomers =
        customersData.filter(
          customer =>
            customer.is_verified === true
        ).length;


      const lockedCustomers =
        customersData.filter(
          customer =>
            customer.locked_until &&
            new Date(
              customer.locked_until
            ) > new Date()
        ).length;


      /* =====================================
         ADMIN STATISTICS
      ===================================== */

      const activeAdmins =
        adminsData.filter(
          admin =>
            admin.is_active === true
        ).length;


      const verifiedAdmins =
        adminsData.filter(
          admin =>
            admin.is_verified === true
        ).length;


      const lockedAdmins =
        adminsData.filter(
          admin =>
            admin.locked_until &&
            new Date(
              admin.locked_until
            ) > new Date()
        ).length;


      /* =====================================
         LOAN APPLICATION STATISTICS
      ===================================== */

      const pendingApplications =
        applicationsData.filter(
          application =>
            normalize(
              application.status
            ) === "pending"
        ).length;


      const underReviewApplications =
        applicationsData.filter(
          application =>
            normalize(
              application.status
            ) === "under review"
        ).length;


      const approvedApplications =
        applicationsData.filter(
          application =>
            normalize(
              application.status
            ) === "approved"
        ).length;


      const rejectedApplications =
        applicationsData.filter(
          application =>
            normalize(
              application.status
            ) === "rejected"
        ).length;


      const totalRequested =
        applicationsData.reduce(
          (
            sum,
            application
          ) =>
            sum +
            money(
              application.amount
            ),
          0
        );


      const approvedRequested =
        applicationsData
          .filter(
            application =>
              normalize(
                application.status
              ) === "approved"
          )
          .reduce(
            (
              sum,
              application
            ) =>
              sum +
              money(
                application.amount
              ),
            0
          );


      const personalLoans =
        applicationsData.filter(
          application =>
            normalize(
              application.loan_type
            ).includes(
              "personal"
            )
        ).length;


      const businessLoans =
        applicationsData.filter(
          application =>
            normalize(
              application.loan_type
            ).includes(
              "business"
            )
        ).length;


      /* =====================================
         LOAN STATISTICS
      ===================================== */

      const totalLoanAmount =
        loansData.reduce(
          (
            sum,
            loan
          ) =>
            sum +
            money(
              loan.loan_amount
            ),
          0
        );


      const totalLoanValue =
        loansData.reduce(
          (
            sum,
            loan
          ) =>
            sum +
            money(
              loan.total_amount
            ),
          0
        );


      const totalAmountPaid =
        loansData.reduce(
          (
            sum,
            loan
          ) =>
            sum +
            money(
              loan.amount_paid
            ),
          0
        );


      const totalRemainingBalance =
        loansData.reduce(
          (
            sum,
            loan
          ) =>
            sum +
            money(
              loan.remaining_balance
            ),
          0
        );


      const activeLoans =
  loansData.filter(
    loan =>
      [
        "active",
        "disbursed",
        "running"
      ].includes(
        normalize(
          loan.loan_status
        )
      )
  ).length;


      const completedLoans =
        loansData.filter(
          loan =>
            [
              "completed",
              "paid",
              "closed"
            ].includes(
              normalize(
                loan.loan_status
              )
            )
        ).length;


      const overdueLoans =
        loansData.filter(
          loan => {

            if (!loan.due_date) {
              return false;
            }

            const dueDate =
              new Date(
                loan.due_date
              );

            return (
              dueDate < new Date() &&
              money(
                loan.remaining_balance
              ) > 0
            );

          }
        ).length;


      /* =====================================
         LOAN SCHEDULE STATISTICS
      ===================================== */

      const totalScheduledAmount =
        schedulesData.reduce(
          (
            sum,
            schedule
          ) =>
            sum +
            money(
              schedule.amount_due
            ),
          0
        );


      const totalScheduledPaid =
        schedulesData.reduce(
          (
            sum,
            schedule
          ) =>
            sum +
            money(
              schedule.amount_paid
            ),
          0
        );


      const totalScheduledRemaining =
        schedulesData.reduce(
          (
            sum,
            schedule
          ) =>
            sum +
            money(
              schedule.remaining_amount
            ),
          0
        );


      const overdueSchedules =
        schedulesData.filter(
          schedule => {

            if (!schedule.due_date) {
              return false;
            }

            return (
              new Date(
                schedule.due_date
              ) < new Date() &&
              money(
                schedule.remaining_amount
              ) > 0
            );

          }
        ).length;


      /* =====================================
         REPAYMENT STATISTICS
      ===================================== */

      const totalRepayments =
        repaymentsData.length;


      const totalRepaymentAmount =
        repaymentsData.reduce(
          (
            sum,
            repayment
          ) =>
            sum +
            money(
              repayment.amount
            ),
          0
        );


      const completedRepayments =
        repaymentsData.filter(
          repayment =>
            isStatus(
              repayment,
              "completed",
              "paid",
              "approved",
              "success",
              "successful"
            )
        ).length;


      const completedRepaymentAmount =
        repaymentsData
          .filter(
            repayment =>
              isStatus(
                repayment,
                "completed",
                "paid",
                "approved",
                "success",
                "successful"
              )
          )
          .reduce(
            (
              sum,
              repayment
            ) =>
              sum +
              money(
                repayment.amount
              ),
            0
          );


      /* =====================================
         DEPOSIT STATISTICS
      ===================================== */

      const totalDeposits =
        depositsData.length;


      const totalDepositAmount =
        depositsData.reduce(
          (
            sum,
            deposit
          ) =>
            sum +
            money(
              deposit.amount
            ),
          0
        );


      const completedDeposits =
        depositsData.filter(
          deposit =>
            isStatus(
              deposit,
              "completed",
              "approved",
              "success",
              "successful"
            )
        );


      const completedDepositAmount =
        completedDeposits.reduce(
          (
            sum,
            deposit
          ) =>
            sum +
            money(
              deposit.amount
            ),
          0
        );


      /* =====================================
         WITHDRAWAL STATISTICS
      ===================================== */

      const totalWithdrawals =
        withdrawalsData.length;


      const totalWithdrawalAmount =
        withdrawalsData.reduce(
          (
            sum,
            withdrawal
          ) =>
            sum +
            money(
              withdrawal.amount
            ),
          0
        );


      const completedWithdrawals =
        withdrawalsData.filter(
          withdrawal =>
            isStatus(
              withdrawal,
              "completed",
              "approved",
              "success",
              "successful"
            )
        );


      const completedWithdrawalAmount =
        completedWithdrawals.reduce(
          (
            sum,
            withdrawal
          ) =>
            sum +
            money(
              withdrawal.amount
            ),
          0
        );
      

      const pendingWithdrawals =
        withdrawalsData.filter(
          withdrawal =>
            isStatus(
              withdrawal,
              "pending"
            )
        ).length;


      /* =====================================
         TRANSFER STATISTICS
      ===================================== */

      const totalTransfers =
        transfersData.length;


      const totalTransferAmount =
        transfersData.reduce(
          (
            sum,
            transfer
          ) =>
            sum +
            money(
              transfer.amount
            ),
          0
        );


      const completedTransfers =
        transfersData.filter(
          transfer =>
            isStatus(
              transfer,
              "completed",
              "approved",
              "success",
              "successful"
            )
        );


      const completedTransferAmount =
        completedTransfers.reduce(
          (
            sum,
            transfer
          ) =>
            sum +
            money(
              transfer.amount
            ),
          0
        );


      /* =====================================
         FEES
      ===================================== */

      const totalFees =
        feesData.reduce(
          (
            sum,
            fee
          ) =>
            sum +
            money(
              fee.amount
            ),
          0
        );


      const paidFees =
        feesData
          .filter(
            fee =>
              isStatus(
                fee,
                "paid",
                "completed",
                "approved",
                "success",
                "successful"
              )
          )
          .reduce(
            (
              sum,
              fee
            ) =>
              sum +
              money(
                fee.amount
              ),
            0
          );


 /* =====================================
   SAVINGS
===================================== */

const completedSavingsDeposits =
  depositsData.filter(
    deposit =>
      isStatus(
        deposit,
        "completed"
      )
  );


const completedSavingsWithdrawals =
  withdrawalsData.filter(
    withdrawal =>
      isStatus(
        withdrawal,
        "completed"
      )
  );


const totalSavingsTransactions =
  completedSavingsDeposits.length +
  completedSavingsWithdrawals.length;


const totalSavingsDeposits =
  completedSavingsDeposits.reduce(
    (
      sum,
      deposit
    ) =>
      sum +
      money(
        deposit.amount
      ),
    0
  );


const totalSavingsWithdrawals =
  completedSavingsWithdrawals.reduce(
    (
      sum,
      withdrawal
    ) =>
      sum +
      money(
        withdrawal.amount
      ),
    0
  );


const totalSavingsAmount =
  totalSavingsDeposits -
  totalSavingsWithdrawals;


      /* =====================================
         INTEREST
      ===================================== */

      const totalInterestRecords =
        interestData.length;


      const totalInterestAmount =
        interestData.reduce(
          (
            sum,
            record
          ) =>
            sum +
            money(
              record.interest_amount
            ),
          0
        );


      /* =====================================
         MONTHLY ACTIVITY
      ===================================== */

      const newCustomersThisMonth =
        customersData.filter(
          customer =>
            isThisMonth(
              customer.created_at
            )
        ).length;


      const applicationsThisMonth =
        applicationsData.filter(
          application =>
            isThisMonth(
              application.created_at
            )
        ).length;


      const loansThisMonth =
        loansData.filter(
          loan =>
            isThisMonth(
              loan.created_at
            )
        ).length;


      const repaymentsThisMonth =
        repaymentsData.filter(
          repayment =>
            isThisMonth(
              repayment.payment_date ||
              repayment.created_at
            )
        );


      const repaymentsThisMonthAmount =
        repaymentsThisMonth.reduce(
          (
            sum,
            repayment
          ) =>
            sum +
            money(
              repayment.amount
            ),
          0
        );
      

   /* =====================================
   ADMIN FINANCIAL BALANCE
===================================== */


/*
 * ACTIVE LOAN PORTFOLIO
 *
 * These are loans that are currently
 * active, disbursed or running.
 */

const activePortfolioLoans =
  loansData.filter(
    loan =>
      [
        "active",
        "disbursed",
        "running"
      ].includes(
        normalize(
          loan.loan_status
        )
      )
  );


const activePortfolioAmount =
  activePortfolioLoans.reduce(
    (
      sum,
      loan
    ) =>
      sum +
      money(
        loan.loan_amount
      ),
    0
  );


/*
 * HISTORICAL DISBURSED LOANS
 *
 * A loan is considered disbursed if
 * its status indicates that funds have
 * reached the disbursement/active stage
 * OR the loan has subsequently been
 * completed, paid or closed.
 *
 * We deliberately do NOT include
 * "approved" because approval alone
 * does not prove that money was disbursed.
 */

const historicallyDisbursedLoans =
  loansData.filter(
    loan =>
      [
        "active",
        "disbursed",
        "running",
        "completed",
        "paid",
        "closed"
      ].includes(
        normalize(
          loan.loan_status
        )
      )
  );


const historicalLoanDisbursedAmount =
  historicallyDisbursedLoans.reduce(
    (
      sum,
      loan
    ) =>
      sum +
      money(
        loan.loan_amount
      ),
    0
  );


const historicalLoanDisbursementCount =
  historicallyDisbursedLoans.length;


/*
 * OUTSTANDING LOAN BALANCE
 *
 * This is the remaining balance recorded
 * on all loan records.
 */

const totalOutstandingLoans =
  totalRemainingBalance;


/*
 * INTEREST
 */

const totalInterestEarned =
  totalInterestAmount;


/*
 * BACKWARD-COMPATIBLE VALUES
 *
 * Keep the existing response keys so
 * the current Admin Dashboard does not
 * break.
 */

const loanDisbursementCount =
  historicalLoanDisbursementCount;


const loanDisbursements =
  historicalLoanDisbursedAmount;


const totalLoanDisbursed =
  historicalLoanDisbursedAmount;


/*
 * ADMIN AVAILABLE BALANCE
 *
 * For now we retain the existing formula
 * so we do not silently redefine the
 * meaning of this financial figure.
 */

const adminAvailableBalance =
  completedDepositAmount +
  completedRepaymentAmount +
  paidFees -
  completedWithdrawalAmount -
  activePortfolioAmount;

  /* =====================================
   12-MONTH FINANCIAL ANALYTICS
===================================== */

const monthlyAnalytics = [];

const now = new Date();

/*
 * Build the last 12 months.
 * Oldest month first.
 */

for (let i = 11; i >= 0; i--) {

  const monthDate = new Date(
    now.getFullYear(),
    now.getMonth() - i,
    1
  );

  const nextMonthDate = new Date(
    now.getFullYear(),
    now.getMonth() - i + 1,
    1
  );

  const year =
    monthDate.getFullYear();

  const month =
    monthDate.getMonth();

  const monthName =
    monthDate.toLocaleString(
      "en-US",
      {
        month: "short"
      }
    );


  /* =====================================
     APPLICATIONS
  ===================================== */

  const monthlyApplications =
    applicationsData.filter(
      application => {

        if (!application.created_at) {
          return false;
        }

        const date =
          new Date(
            application.created_at
          );

        return (
          date >= monthDate &&
          date < nextMonthDate
        );

      }
    );


  /* =====================================
     LOANS / DISBURSEMENTS
  ===================================== */

  const monthlyLoans =
    loansData.filter(
      loan => {

        const dateValue =
          loan.approval_date ||
          loan.created_at;

        if (!dateValue) {
          return false;
        }

        const date =
          new Date(
            dateValue
          );

        return (
          date >= monthDate &&
          date < nextMonthDate
        );

      }
    );


  const monthlyDisbursements =
    monthlyLoans.filter(
      loan =>
        [
          "active",
          "disbursed",
          "running"
        ].includes(
          normalize(
            loan.loan_status
          )
        )
    );


  const monthlyDisbursedAmount =
    monthlyDisbursements.reduce(
      (
        sum,
        loan
      ) =>
        sum +
        money(
          loan.loan_amount
        ),
      0
    );


  /* =====================================
     REPAYMENTS
  ===================================== */

  const monthlyRepayments =
    repaymentsData.filter(
      repayment => {

        const dateValue =
          repayment.payment_date ||
          repayment.created_at;

        if (!dateValue) {
          return false;
        }

        const date =
          new Date(
            dateValue
          );

        return (
          date >= monthDate &&
          date < nextMonthDate
        );

      }
    );


  const monthlyRepaymentAmount =
    monthlyRepayments.reduce(
      (
        sum,
        repayment
      ) =>
        sum +
        money(
          repayment.amount
        ),
      0
    );


  /* =====================================
     DEPOSITS
  ===================================== */

  const monthlyDeposits =
    depositsData.filter(
      deposit => {

        if (!deposit.created_at) {
          return false;
        }

        const date =
          new Date(
            deposit.created_at
          );

        return (
          date >= monthDate &&
          date < nextMonthDate
        );

      }
    );


  const monthlyDepositAmount =
    monthlyDeposits.reduce(
      (
        sum,
        deposit
      ) =>
        sum +
        money(
          deposit.amount
        ),
      0
    );


  /* =====================================
     WITHDRAWALS
  ===================================== */

  const monthlyWithdrawals =
    withdrawalsData.filter(
      withdrawal => {

        if (!withdrawal.created_at) {
          return false;
        }

        const date =
          new Date(
            withdrawal.created_at
          );

        return (
          date >= monthDate &&
          date < nextMonthDate
        );

      }
    );


  const monthlyWithdrawalAmount =
    monthlyWithdrawals.reduce(
      (
        sum,
        withdrawal
      ) =>
        sum +
        money(
          withdrawal.amount
        ),
      0
    );


  /* =====================================
     NEW CUSTOMERS
  ===================================== */

  const monthlyCustomers =
    customersData.filter(
      customer => {

        if (!customer.created_at) {
          return false;
        }

        const date =
          new Date(
            customer.created_at
          );

        return (
          date >= monthDate &&
          date < nextMonthDate
        );

      }
    ).length;


  /* =====================================
     MONTHLY RESULT
  ===================================== */

  monthlyAnalytics.push({

    year,

    month:
      month + 1,

    monthName,

    applications:
      monthlyApplications.length,

    loans:
      monthlyLoans.length,

    disbursedLoans:
      monthlyDisbursements.length,

    disbursedAmount:
      monthlyDisbursedAmount,

    repayments:
      monthlyRepayments.length,

    repaymentAmount:
      monthlyRepaymentAmount,

    deposits:
      monthlyDeposits.length,

    depositAmount:
      monthlyDepositAmount,

    withdrawals:
      monthlyWithdrawals.length,

    withdrawalAmount:
      monthlyWithdrawalAmount,

    newCustomers:
      monthlyCustomers

  });

}


/* =====================================
   ANALYTICS TOTALS
===================================== */

const analyticsTotals = {

  applications:
    monthlyAnalytics.reduce(
      (sum, item) =>
        sum +
        item.applications,
      0
    ),

  disbursedAmount:
    monthlyAnalytics.reduce(
      (sum, item) =>
        sum +
        item.disbursedAmount,
      0
    ),

  repaymentAmount:
    monthlyAnalytics.reduce(
      (sum, item) =>
        sum +
        item.repaymentAmount,
      0
    ),

  depositAmount:
    monthlyAnalytics.reduce(
      (sum, item) =>
        sum +
        item.depositAmount,
      0
    ),

  withdrawalAmount:
    monthlyAnalytics.reduce(
      (sum, item) =>
        sum +
        item.withdrawalAmount,
      0
    ),

  newCustomers:
    monthlyAnalytics.reduce(
      (sum, item) =>
        sum +
        item.newCustomers,
      0
    )

};


      /* =====================================
         RESPONSE
      ===================================== */

      /* =====================================
         PERIOD BREAKDOWNS FOR REPORTS
      ===================================== */

      const periodBreakdown =

        buildPeriodBreakdown({

          customers: customersData,

          applications: applicationsData,

          loans: loansData,

          repayments: repaymentsData,

          deposits: depositsData,

          withdrawals: withdrawalsData,

          now

        });


      const statisticsResponseBody = {

        success: true,

        statistics: {

          periodBreakdown,

          monthlyAnalytics,

          analyticsTotals,

          totalCustomers:
            customersData.length,

          activeCustomers,

          verifiedCustomers,

          lockedCustomers,

          totalCustomerBalance,

          adminAvailableBalance,

          totalLoanDisbursed,

          loanDisbursementCount,

          totalOutstandingLoans,

          totalInterestEarned,

          newCustomersThisMonth,

          totalAdmins:
            adminsData.length,

          activeAdmins,

          verifiedAdmins,

          lockedAdmins,

          totalApplications:
            applicationsData.length,

          pendingApplications,

          underReviewApplications,

          approvedLoans:
            approvedApplications,

          rejectedApplications,

          totalRequested,

          approvedRequested,

          personalLoans,

          businessLoans,

          applicationsThisMonth,

          totalLoans:
            loansData.length,

          activeLoans,

          completedLoans,

          overdueLoans,

          totalLoanAmount,

          totalLoanValue,

          totalAmountPaid,

          totalRemainingBalance,

          loansThisMonth,

          totalSchedules:
            schedulesData.length,

          totalScheduledAmount,

          totalScheduledPaid,

          totalScheduledRemaining,

          overdueSchedules,

          totalRepayments,

          totalRepaymentAmount,

          completedRepayments,

          completedRepaymentAmount,

          repaymentsThisMonth:
            repaymentsThisMonth.length,

          repaymentsThisMonthAmount,

          totalDeposits,

          totalDepositAmount,

          completedDepositAmount,

          totalWithdrawals,

          totalWithdrawalAmount,

          completedWithdrawalAmount,

          pendingWithdrawals,

          totalTransfers,

          totalTransferAmount,

          completedTransferAmount,

          totalFees,

          paidFees,

          totalSavingsTransactions,

          totalSavingsDeposits,

          totalSavingsWithdrawals,

          totalSavingsAmount,

          totalInterestRecords,

          totalInterestAmount

        }

      };

      statisticsCache = {
        at: Date.now(),
        body: statisticsResponseBody
      };

      res.json(statisticsResponseBody);

    } catch (error) {

      console.error(
        "Admin statistics error:",
        error
      );

      res.status(500).json({

        success: false,

        message:
          "Failed to load admin statistics.",


      });

    }

  }
);


/* =========================================
   GET AUDIT LOGS
========================================= */

app.get(
  "/api/admin/audit-logs",

  authenticateAdmin,

  async (req, res) => {

    /*
      Prefer the durable Supabase audit log when it is
      available; fall back to the in-memory copy.
    */
    if (
      auditLogPersistence === "supabase"
    ) {

      try {

        const {
          data,
          error
        } = await supabase
          .from("audit_logs")
          .select(
            "id, date, user, action, status"
          )
          .order(
            "date",
            { ascending: false }
          )
          .limit(200);


        if (!error && data) {
          return res.json({
            success: true,
            auditLogs: data
          });
        }

      } catch (error) {
        console.error(
          "AUDIT LOGS READ ERROR:",
          error
        );
      }

    }

    return res.json({

      success: true,

      auditLogs

    });

  }
);


/* =====================================================
   SECURITY
   REAL SUPABASE DATA
===================================================== */


/* =========================================
   SECURITY OVERVIEW
========================================= */

app.get(
  "/api/admin/security/overview",

  authenticateAdmin,

  async (req, res) => {

    try {

      const [
        loginAttemptsResult,
        securityEventsResult,
        activeSessionsResult
      ] = await Promise.all([

        supabase
          .from("login_attempts")
          .select("*", {
            count: "exact",
            head: true
          }),

        supabase
          .from("security_events")
          .select("*", {
            count: "exact",
            head: true
          }),

        supabase
          .from("customer_sessions")
          .select("*", {
            count: "exact",
            head: true
          })
          .eq(
            "is_active",
            true
          )

      ]);


      if (
        loginAttemptsResult.error
      ) {

        console.error(
          "SECURITY LOGIN ATTEMPTS COUNT ERROR:",
          loginAttemptsResult.error
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to load login attempt statistics.",


        });

      }


      if (
        securityEventsResult.error
      ) {

        console.error(
          "SECURITY EVENTS COUNT ERROR:",
          securityEventsResult.error
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to load security event statistics.",


        });

      }


      if (
        activeSessionsResult.error
      ) {

        console.error(
          "ACTIVE CUSTOMER SESSIONS COUNT ERROR:",
          activeSessionsResult.error
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to load active customer session statistics.",


        });

      }


      res.json({

        success: true,

        statistics: {

          failedLogins:
            loginAttemptsResult.count || 0,

          securityEvents:
            securityEventsResult.count || 0,

          activeSessions:
            activeSessionsResult.count || 0

        },

        securityStatus: {

          loginProtection:
            "ACTIVE",

          sessionMonitoring:
            "ACTIVE",

          securityMonitoring:
            "ACTIVE"

        }

      });

    } catch (error) {

      console.error(
        "SECURITY OVERVIEW ERROR:",
        error
      );

      res.status(500).json({

        success: false,

        message:
          "Security overview could not be loaded.",


      });

    }

  }
);


/* =========================================
   LOGIN ACTIVITY
========================================= */

app.get(
  "/api/admin/security/login-attempts",

  authenticateAdmin,

  async (req, res) => {

    try {

      const {
        data,
        error
      } = await supabase
        .from("login_attempts")
        .select("*")
        .limit(100);


      if (error) {

        console.error(
          "LOGIN ACTIVITY ERROR:",
          error
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to load login activity.",


        });

      }


      res.json({

        success: true,

        loginAttempts:
          data || []

      });

    } catch (error) {

      console.error(
        "LOGIN ACTIVITY SERVER ERROR:",
        error
      );

      res.status(500).json({

        success: false,

        message:
          "Login activity could not be loaded.",


      });

    }

  }
);


/* =========================================
   SECURITY EVENTS
========================================= */

app.get(
  "/api/admin/security/events",

  authenticateAdmin,

  async (req, res) => {

    try {

      const {
        data,
        error
      } = await supabase
        .from("security_events")
        .select("*")
        .limit(100);


      if (error) {

        console.error(
          "SECURITY EVENTS ERROR:",
          error
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to load security events.",


        });

      }


      res.json({

        success: true,

        securityEvents:
          data || []

      });

    } catch (error) {

      console.error(
        "SECURITY EVENTS SERVER ERROR:",
        error
      );

      res.status(500).json({

        success: false,

        message:
          "Security events could not be loaded.",


      });

    }

  }
);


/* =========================================
   ACTIVE CUSTOMER SESSIONS
========================================= */

app.get(
  "/api/admin/security/active-sessions",

  authenticateAdmin,

  async (req, res) => {

    try {

      const {
        data,
        error
      } = await supabase
        .from("customer_sessions")
        .select("*")
        .eq(
          "is_active",
          true
        )
        .limit(100);


      if (error) {

        console.error(
          "ACTIVE CUSTOMER SESSIONS ERROR:",
          error
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to load active customer sessions.",


        });

      }


      res.json({

        success: true,

        activeSessions:
          data || []

      });

    } catch (error) {

      console.error(
        "ACTIVE CUSTOMER SESSIONS SERVER ERROR:",
        error
      );

      res.status(500).json({

        success: false,

        message:
          "Active customer sessions could not be loaded.",


      });

    }

  }
);


/* =========================================
   SECURITY - ALL DATA
   Useful for the Admin Dashboard
========================================= */

app.get(
  "/api/admin/security",

  authenticateAdmin,

  async (req, res) => {

    try {

      const [
        loginAttempts,
        securityEvents,
        activeSessions
      ] = await Promise.all([

        supabase
          .from("login_attempts")
          .select("*")
          .limit(100),

        supabase
          .from("security_events")
          .select("*")
          .limit(100),

        supabase
          .from("customer_sessions")
          .select("*")
          .eq(
            "is_active",
            true
          )
          .limit(100)

      ]);


      if (
        loginAttempts.error
      ) {

        return res.status(500).json({

          success: false,

          message:
            "Unable to load login attempts.",


        });

      }


      if (
        securityEvents.error
      ) {

        return res.status(500).json({

          success: false,

          message:
            "Unable to load security events.",


        });

      }


      if (
        activeSessions.error
      ) {

        return res.status(500).json({

          success: false,

          message:
            "Unable to load active sessions.",


        });

      }


      res.json({

        success: true,

        statistics: {

          failedLogins:
            loginAttempts.data?.length || 0,

          securityEvents:
            securityEvents.data?.length || 0,

          activeSessions:
            activeSessions.data?.length || 0

        },

        loginAttempts:
          loginAttempts.data || [],

        securityEvents:
          securityEvents.data || [],

        activeSessions:
          activeSessions.data || [],

        securityStatus: {

          loginProtection:
            "ACTIVE",

          sessionMonitoring:
            "ACTIVE",

          securityMonitoring:
            "ACTIVE"

        }

      });

    } catch (error) {

      console.error(
        "SECURITY API ERROR:",
        error
      );

      res.status(500).json({

        success: false,

        message:
          "Security system could not be loaded.",


      });

    }

  }
);


/* =========================================
   ADMIN ACCOUNT RECOVERY
   REQUEST RECOVERY OTP
========================================= */

const recoveryRequests =
  new Map();


app.post(
  "/api/admin/recovery/request",

  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    name: "admin-recovery-request"
  }),

  async (req, res) => {

    try {

      const {
        email
      } = req.body;


      if (!email) {

        return res.status(400).json({

          success: false,

          message:
            "Administrator email is required."

        });

      }


      const normalizedEmail =
        email
          .trim()
          .toLowerCase();


      /* =====================================
         FIND ADMIN IN SUPABASE
      ===================================== */

      const {
        data: adminRecord,
        error: adminError
      } = await supabase
        .from("admins")
        .select(`
          id,
          full_name,
          email,
          is_active,
          is_verified,
          auth_user_id
        `)
        .ilike(
          "email",
          normalizedEmail
        )
        .maybeSingle();


      if (adminError) {

        console.error(
          "RECOVERY ADMIN LOOKUP ERROR:",
          adminError
        );

        return res.status(500).json({

          success: false,

          message:
            "Unable to process account recovery."

        });

      }


      /* =====================================
         DO NOT REVEAL WHETHER EMAIL EXISTS
      ===================================== */

      if (
        !adminRecord ||
        adminRecord.is_active === false
      ) {

        return res.json({

          success: true,

          message:
            "If the administrator account exists, a recovery OTP will be sent."

        });

      }


      /* =====================================
         GENERATE 6-DIGIT OTP
      ===================================== */

      const otp =
        crypto
          .randomInt(
            100000,
            1000000
          )
          .toString();


      const expiresAt =
        Date.now() +
        (10 * 60 * 1000);


      /* =====================================
         STORE OTP TEMPORARILY
      ===================================== */

      recoveryRequests.set(
        normalizedEmail,
        {

          otp,

          adminId:
            adminRecord.id,

          expiresAt,

          attempts:
            0

        }
      );


      /* =====================================
         SECURITY LOG
      ===================================== */

      addAuditLog(
        normalizedEmail,
        "Administrator account recovery requested"
      );


      /* =====================================
         OTP DELIVERY

         No email/SMS provider is connected yet, so
         the OTP can only be handed out through the
         server log. Writing recovery OTPs to the
         log in production leaks a credential to
         anyone with log access, so it now requires
         the explicit ADMIN_OTP_LOG=true flag.

         Connect a real delivery provider and remove
         this flag when possible.
      ===================================== */

      const otpLoggingEnabled =
        String(
          process.env.ADMIN_OTP_LOG || ""
        )
          .trim()
          .toLowerCase() === "true";


      if (otpLoggingEnabled) {

        console.log(
          "ADMIN RECOVERY OTP:",
          {
            email:
              normalizedEmail,

            otp,

            expiresAt:
              new Date(
                expiresAt
              ).toISOString()

          }
        );

      } else {

        console.warn(
          "ADMIN RECOVERY: An OTP was generated for " +
          normalizedEmail +
          " but was NOT logged. Set ADMIN_OTP_LOG=true " +
          "(development only) until real OTP delivery is connected."
        );

      }


      /* =====================================
         RESPONSE
      ===================================== */

      return res.json({

        success: true,

        message:
          "Recovery OTP generated successfully."

      });

    } catch (error) {

      console.error(
        "ADMIN RECOVERY REQUEST ERROR:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "Account recovery could not be completed."

      });

    }

  }
);


/* =========================================
   ADMIN ACCOUNT RECOVERY
   VERIFY RECOVERY OTP
========================================= */

app.post(
  "/api/admin/recovery/verify",

  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    name: "admin-recovery-verify"
  }),

  async (req, res) => {

    try {

      const {
        email,
        otp
      } = req.body;


      if (
        !email ||
        !otp
      ) {

        return res.status(400).json({

          success: false,

          message:
            "Administrator email and OTP are required."

        });

      }


      const normalizedEmail =
        email
          .trim()
          .toLowerCase();


      const recovery =
        recoveryRequests.get(
          normalizedEmail
        );


      if (!recovery) {

        return res.status(400).json({

          success: false,

          message:
            "No active recovery request was found."

        });

      }


      /* =====================================
         CHECK OTP EXPIRATION
      ===================================== */

      if (
        Date.now() >
        recovery.expiresAt
      ) {

        recoveryRequests.delete(
          normalizedEmail
        );

        return res.status(400).json({

          success: false,

          message:
            "This recovery OTP has expired. Please request a new OTP."

        });

      }


      /* =====================================
         LIMIT OTP ATTEMPTS
      ===================================== */

      if (
        recovery.attempts >= 5
      ) {

        recoveryRequests.delete(
          normalizedEmail
        );

        return res.status(429).json({

          success: false,

          message:
            "Too many incorrect OTP attempts. Please request a new OTP."

        });

      }


      /* =====================================
         CHECK OTP
      ===================================== */

      if (
        String(otp).trim() !==
        recovery.otp
      ) {

        recovery.attempts +=
          1;

        return res.status(400).json({

          success: false,

          message:
            "Invalid recovery OTP."

        });

      }


      /* =====================================
         OTP VERIFIED
      ===================================== */

      recovery.verified =
        true;

      recovery.verifiedAt =
        Date.now();


      /* =====================================
         SECURITY LOG
      ===================================== */

      addAuditLog(
        normalizedEmail,
        "Administrator recovery OTP verified"
      );


      return res.json({

        success: true,

        message:
          "Recovery OTP verified successfully.",

        email:
          normalizedEmail

      });

    } catch (error) {

      console.error(
        "ADMIN RECOVERY OTP VERIFY ERROR:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "OTP verification could not be completed."

      });

    }

  }
);


/* =========================================
   ADMIN ACCOUNT RECOVERY
   RESET ADMIN PASSWORD
========================================= */

app.post(
  "/api/admin/recovery/reset-password",

  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    name: "admin-recovery-reset"
  }),

  async (req, res) => {

    try {

      const {
        email,
        otp,
        newPassword
      } = req.body;


      /* =====================================
         VALIDATE INPUT
      ===================================== */

      if (
        !email ||
        !otp ||
        !newPassword
      ) {

        return res.status(400).json({

          success: false,

          message:
            "Email, OTP and new password are required."

        });

      }


      const normalizedEmail =
        email
          .trim()
          .toLowerCase();


      /* =====================================
         FIND RECOVERY REQUEST
      ===================================== */

      const recovery =
        recoveryRequests.get(
          normalizedEmail
        );


      if (!recovery) {

        return res.status(400).json({

          success: false,

          message:
            "No active recovery request was found. Please request a new OTP."

        });

      }


      /* =====================================
         CHECK OTP EXPIRATION
      ===================================== */

      if (
        Date.now() >
        recovery.expiresAt
      ) {

        recoveryRequests.delete(
          normalizedEmail
        );

        return res.status(400).json({

          success: false,

          message:
            "This recovery OTP has expired. Please request a new OTP."

        });

      }


      /* =====================================
         CHECK OTP

         Wrong attempts must be counted here too,
         otherwise this endpoint could be used to
         brute-force the 6-digit OTP while bypassing
         the attempt limit enforced by /verify.
      ===================================== */

      if (
        String(otp).trim() !==
        recovery.otp
      ) {

        recovery.attempts +=
          1;


        if (
          recovery.attempts >= 5
        ) {

          recoveryRequests.delete(
            normalizedEmail
          );

          return res.status(429).json({

            success: false,

            message:
              "Too many incorrect OTP attempts. Please request a new OTP."

          });

        }


        return res.status(400).json({

          success: false,

          message:
            "Invalid recovery OTP."

        });

      }


      /* =====================================
         REQUIRE STRONG PASSWORD
      ===================================== */

      if (
        String(newPassword).length < 8
      ) {

        return res.status(400).json({

          success: false,

          message:
            "New password must contain at least 8 characters."

        });

      }


      /* =====================================
         CHECK OTP WAS VERIFIED
      ===================================== */

      if (
        recovery.verified !== true
      ) {

        return res.status(403).json({

          success: false,

          message:
            "Please verify the recovery OTP before resetting the password."

        });

      }


      /* =====================================
         SET NEW PASSWORD
      ===================================== */

      recoveredAdminPassword =
        String(newPassword);


      /* =====================================
         INVALIDATE RECOVERY REQUEST
      ===================================== */

      recoveryRequests.delete(
        normalizedEmail
      );


      /* =====================================
         LOG SECURITY EVENT
      ===================================== */

      addAuditLog(
        normalizedEmail,
        "Administrator password reset successfully"
      );


      /* =====================================
         LOGOUT EXISTING ADMIN SESSIONS
      ===================================== */

      evictAllAdminSessions();


      /* =====================================
         RESPONSE
      ===================================== */

      return res.json({

        success: true,

        message:
          "Administrator password reset successfully. You can now log in with your new password."

      });

    } catch (error) {

      console.error(
        "ADMIN PASSWORD RESET ERROR:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "Administrator password reset could not be completed."

      });

    }

  }
);


/* =========================================
   404 HANDLER
========================================= */

app.use(
  (req, res) => {

    res.status(404).json({

      success: false,

      message:
        "Route not found."

    });

  }
);


/* =========================================
   SESSION HOUSEKEEPING
=========================================

  customer_sessions rows that expired more than
  seven days ago are unusable; purge them so the
  table does not grow without bound. (Admin
  sessions live in memory and expire on their own.)
*/
const SESSION_SWEEP_INTERVAL_MS =
  6 * 60 * 60 * 1000; // every 6 hours


async function sweepExpiredCustomerSessions() {

  try {

    const cutoff =
      new Date(
        Date.now() -
        7 * 24 * 60 * 60 * 1000
      ).toISOString();


    const { error } = await supabase
      .from("customer_sessions")
      .delete()
      .lt("expires_at", cutoff);


    if (error) {

      console.error(
        "Session sweep error:",
        error
      );

    }

  } catch (error) {

    console.error(
      "Session sweep failed:",
      error
    );

  }

}


setInterval(
  sweepExpiredCustomerSessions,
  SESSION_SWEEP_INTERVAL_MS
).unref();


/* =========================================
   START SERVER
========================================= */

app.listen(
  PORT,

  "0.0.0.0",

  () => {

    console.log(
      `JAY C O B Backend running on port ${PORT}`
    );

  }
);
