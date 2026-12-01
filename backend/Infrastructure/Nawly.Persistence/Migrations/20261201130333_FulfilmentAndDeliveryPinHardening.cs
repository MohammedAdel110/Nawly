using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Nawly.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class FulfilmentAndDeliveryPinHardening : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "delivery_confirmation_code",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "delivery_confirmation_code_hash",
                table: "orders");

            migrationBuilder.AddColumn<int>(
                name: "delivery_pin_attempts",
                table: "orders",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<string>(
                name: "delivery_pin_ciphertext",
                table: "orders",
                type: "character varying(160)",
                maxLength: 160,
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_delivery_pin_attempts_non_negative",
                table: "orders",
                sql: "delivery_pin_attempts >= 0");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_delivery_pin_attempts_non_negative",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "delivery_pin_attempts",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "delivery_pin_ciphertext",
                table: "orders");

            migrationBuilder.AddColumn<string>(
                name: "delivery_confirmation_code",
                table: "orders",
                type: "character varying(16)",
                maxLength: 16,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "delivery_confirmation_code_hash",
                table: "orders",
                type: "character varying(128)",
                maxLength: 128,
                nullable: true);
        }
    }
}
