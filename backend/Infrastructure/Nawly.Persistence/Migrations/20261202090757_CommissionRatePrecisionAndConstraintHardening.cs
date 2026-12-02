using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Nawly.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class CommissionRatePrecisionAndConstraintHardening : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_stores_commission_range",
                table: "stores");

            migrationBuilder.AlterColumn<decimal>(
                name: "commission_rate",
                table: "stores",
                type: "numeric(5,4)",
                precision: 5,
                scale: 4,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(5,2)",
                oldPrecision: 5,
                oldScale: 2,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "commission_rate",
                table: "orders",
                type: "numeric(5,4)",
                precision: 5,
                scale: 4,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(5,2)",
                oldPrecision: 5,
                oldScale: 2);

            migrationBuilder.AddCheckConstraint(
                name: "ck_stores_commission_range",
                table: "stores",
                sql: "commission_rate >= 0 AND commission_rate <= 1");

            migrationBuilder.AddCheckConstraint(
                name: "ck_orders_commission_range",
                table: "orders",
                sql: "commission_rate >= 0 AND commission_rate <= 1");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_stores_commission_range",
                table: "stores");

            migrationBuilder.DropCheckConstraint(
                name: "ck_orders_commission_range",
                table: "orders");

            migrationBuilder.AlterColumn<decimal>(
                name: "commission_rate",
                table: "stores",
                type: "numeric(5,2)",
                precision: 5,
                scale: 2,
                nullable: true,
                oldClrType: typeof(decimal),
                oldType: "numeric(5,4)",
                oldPrecision: 5,
                oldScale: 4,
                oldNullable: true);

            migrationBuilder.AlterColumn<decimal>(
                name: "commission_rate",
                table: "orders",
                type: "numeric(5,2)",
                precision: 5,
                scale: 2,
                nullable: false,
                oldClrType: typeof(decimal),
                oldType: "numeric(5,4)",
                oldPrecision: 5,
                oldScale: 4);

            migrationBuilder.AddCheckConstraint(
                name: "ck_stores_commission_range",
                table: "stores",
                sql: "commission_rate >= 0 AND commission_rate <= 100");
        }
    }
}
