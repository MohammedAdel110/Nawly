using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Nawly.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ProductionReadinessHardening : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_web_push_subscriptions_user_id_endpoint",
                table: "web_push_subscriptions");

            migrationBuilder.DropIndex(
                name: "ix_stores_slug",
                table: "stores");

            migrationBuilder.DropIndex(
                name: "ix_store_staff_user_id",
                table: "store_staff");

            migrationBuilder.DropIndex(
                name: "ix_outbox_messages_processed_at_locked_until_occurred_at",
                table: "outbox_messages");

            migrationBuilder.AddColumn<decimal>(
                name: "store_funded_discount",
                table: "orders",
                type: "numeric(12,2)",
                precision: 12,
                scale: 2,
                nullable: false,
                defaultValue: 0m);

            migrationBuilder.AddColumn<int>(
                name: "pin_attempts",
                table: "deliveries",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<Guid>(
                name: "area_id",
                table: "courier_profiles",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "license_plate",
                table: "courier_profiles",
                type: "character varying(32)",
                maxLength: 32,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "daily_order_sequences",
                columns: table => new
                {
                    cairo_date = table.Column<DateOnly>(type: "date", nullable: false),
                    last_value = table.Column<int>(type: "integer", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_daily_order_sequences", x => x.cairo_date);
                    table.CheckConstraint("ck_daily_order_sequences_last_value_positive", "last_value >= 0");
                });

            migrationBuilder.CreateIndex(
                name: "ix_web_push_subscriptions_user_id_endpoint",
                table: "web_push_subscriptions",
                columns: new[] { "user_id", "endpoint" },
                unique: true,
                filter: "is_deleted = false");

            migrationBuilder.CreateIndex(
                name: "ix_stores_slug",
                table: "stores",
                column: "slug",
                unique: true,
                filter: "is_deleted = false");

            migrationBuilder.AddCheckConstraint(
                name: "ck_stores_commission_range",
                table: "stores",
                sql: "commission_rate >= 0 AND commission_rate <= 100");

            migrationBuilder.AddCheckConstraint(
                name: "ck_stores_min_order_non_negative",
                table: "stores",
                sql: "min_order_amount >= 0");

            migrationBuilder.CreateIndex(
                name: "ix_store_staff_user_id",
                table: "store_staff",
                column: "user_id",
                filter: "is_deleted = false");

            migrationBuilder.AddCheckConstraint(
                name: "ck_reviews_ratings_range",
                table: "reviews",
                sql: "store_rating BETWEEN 1 AND 5 AND (courier_rating IS NULL OR courier_rating BETWEEN 1 AND 5)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_products_price_non_negative",
                table: "products",
                sql: "price >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_products_stock_non_negative",
                table: "products",
                sql: "stock_quantity IS NULL OR stock_quantity >= 0");

            migrationBuilder.CreateIndex(
                name: "ix_payments_status_initiated_at",
                table: "payments",
                columns: new[] { "status", "initiated_at" });

            migrationBuilder.CreateIndex(
                name: "ix_outbox_messages_occurred_at_locked_until",
                table: "outbox_messages",
                columns: new[] { "occurred_at", "locked_until" },
                filter: "processed_at IS NULL AND is_deleted = false");

            migrationBuilder.CreateIndex(
                name: "ix_orders_estimated_delivery_at",
                table: "orders",
                column: "estimated_delivery_at");

            migrationBuilder.CreateIndex(
                name: "ix_orders_placed_at",
                table: "orders",
                column: "placed_at");

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_amounts_non_negative",
                table: "orders",
                sql: "subtotal >= 0 AND delivery_fee >= 0 AND service_fee >= 0 AND tax_amount >= 0 AND discount_amount >= 0 AND store_funded_discount >= 0 AND total >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_ledger_entries_amount_positive",
                table: "ledger_entries",
                sql: "amount > 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_deliveries_amounts_non_negative",
                table: "deliveries",
                sql: "courier_payout >= 0 AND cod_amount >= 0 AND pin_attempts >= 0");

            migrationBuilder.CreateIndex(
                name: "ix_courier_profiles_area_id",
                table: "courier_profiles",
                column: "area_id");

            migrationBuilder.AddCheckConstraint(
                name: "ck_courier_profiles_cash_non_negative",
                table: "courier_profiles",
                sql: "cash_on_hand >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_courier_profiles_max_concurrent_positive",
                table: "courier_profiles",
                sql: "max_concurrent_deliveries >= 1");

            migrationBuilder.CreateIndex(
                name: "ix_audit_logs_at",
                table: "audit_logs",
                column: "at");

            migrationBuilder.Sql(
                "UPDATE store_categories SET is_active = false WHERE id = '33333333-3333-3333-3333-333333330003';");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "daily_order_sequences");

            migrationBuilder.DropIndex(
                name: "ix_web_push_subscriptions_user_id_endpoint",
                table: "web_push_subscriptions");

            migrationBuilder.DropIndex(
                name: "ix_stores_slug",
                table: "stores");

            migrationBuilder.DropCheckConstraint(
                name: "ck_stores_commission_range",
                table: "stores");

            migrationBuilder.DropCheckConstraint(
                name: "ck_stores_min_order_non_negative",
                table: "stores");

            migrationBuilder.DropIndex(
                name: "ix_store_staff_user_id",
                table: "store_staff");

            migrationBuilder.DropCheckConstraint(
                name: "ck_reviews_ratings_range",
                table: "reviews");

            migrationBuilder.DropCheckConstraint(
                name: "ck_products_price_non_negative",
                table: "products");

            migrationBuilder.DropCheckConstraint(
                name: "ck_products_stock_non_negative",
                table: "products");

            migrationBuilder.DropIndex(
                name: "ix_payments_status_initiated_at",
                table: "payments");

            migrationBuilder.DropIndex(
                name: "ix_outbox_messages_occurred_at_locked_until",
                table: "outbox_messages");

            migrationBuilder.DropIndex(
                name: "ix_orders_estimated_delivery_at",
                table: "orders");

            migrationBuilder.DropIndex(
                name: "ix_orders_placed_at",
                table: "orders");

            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_amounts_non_negative",
                table: "orders");

            migrationBuilder.DropCheckConstraint(
                name: "ck_ledger_entries_amount_positive",
                table: "ledger_entries");

            migrationBuilder.DropCheckConstraint(
                name: "ck_deliveries_amounts_non_negative",
                table: "deliveries");

            migrationBuilder.DropIndex(
                name: "ix_courier_profiles_area_id",
                table: "courier_profiles");

            migrationBuilder.DropCheckConstraint(
                name: "ck_courier_profiles_cash_non_negative",
                table: "courier_profiles");

            migrationBuilder.DropCheckConstraint(
                name: "ck_courier_profiles_max_concurrent_positive",
                table: "courier_profiles");

            migrationBuilder.DropIndex(
                name: "ix_audit_logs_at",
                table: "audit_logs");

            migrationBuilder.DropColumn(
                name: "store_funded_discount",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "pin_attempts",
                table: "deliveries");

            migrationBuilder.DropColumn(
                name: "area_id",
                table: "courier_profiles");

            migrationBuilder.DropColumn(
                name: "license_plate",
                table: "courier_profiles");

            migrationBuilder.CreateIndex(
                name: "ix_web_push_subscriptions_user_id_endpoint",
                table: "web_push_subscriptions",
                columns: new[] { "user_id", "endpoint" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_stores_slug",
                table: "stores",
                column: "slug",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_store_staff_user_id",
                table: "store_staff",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ix_outbox_messages_processed_at_locked_until_occurred_at",
                table: "outbox_messages",
                columns: new[] { "processed_at", "locked_until", "occurred_at" },
                filter: "processed_at IS NULL");
        }
    }
}
