using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Nawly.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class LedgerAndSettlementIntegrity : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_settlement_lines_ledger_entry_id",
                table: "settlement_lines");

            migrationBuilder.AddColumn<string>(
                name: "entry_code",
                table: "ledger_entries",
                type: "character varying(60)",
                maxLength: 60,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "idempotency_key",
                table: "ledger_entries",
                type: "character varying(220)",
                maxLength: 220,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "reference_id",
                table: "ledger_entries",
                type: "character varying(100)",
                maxLength: 100,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<string>(
                name: "reference_type",
                table: "ledger_entries",
                type: "character varying(40)",
                maxLength: 40,
                nullable: false,
                defaultValue: "");

            migrationBuilder.Sql(
                """
                UPDATE ledger_entries
                SET reference_type = CASE
                        WHEN order_id IS NOT NULL THEN 'Order'
                        WHEN settlement_id IS NOT NULL THEN 'Settlement'
                        ELSE 'LegacyLedgerEntry'
                    END,
                    reference_id = COALESCE(order_id::text, settlement_id::text, id::text),
                    entry_code = 'legacy_' || id::text,
                    idempotency_key = 'legacy:' || id::text
                WHERE idempotency_key = '' OR reference_type = '' OR reference_id = '' OR entry_code = '';
                """);

            migrationBuilder.CreateIndex(
                name: "ix_settlement_lines_ledger_entry_id",
                table: "settlement_lines",
                column: "ledger_entry_id",
                unique: true,
                filter: "is_deleted = false");

            migrationBuilder.CreateIndex(
                name: "ix_ledger_entries_idempotency_key",
                table: "ledger_entries",
                column: "idempotency_key",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_ledger_entries_reference_account_entry_unique",
                table: "ledger_entries",
                columns: new[] { "reference_type", "reference_id", "account_type", "account_id", "entry_code", "direction" },
                unique: true)
                .Annotation("Npgsql:NullsDistinct", false);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_settlement_lines_ledger_entry_id",
                table: "settlement_lines");

            migrationBuilder.DropIndex(
                name: "ix_ledger_entries_idempotency_key",
                table: "ledger_entries");

            migrationBuilder.DropIndex(
                name: "ix_ledger_entries_reference_account_entry_unique",
                table: "ledger_entries");

            migrationBuilder.DropColumn(
                name: "entry_code",
                table: "ledger_entries");

            migrationBuilder.DropColumn(
                name: "idempotency_key",
                table: "ledger_entries");

            migrationBuilder.DropColumn(
                name: "reference_id",
                table: "ledger_entries");

            migrationBuilder.DropColumn(
                name: "reference_type",
                table: "ledger_entries");

            migrationBuilder.CreateIndex(
                name: "ix_settlement_lines_ledger_entry_id",
                table: "settlement_lines",
                column: "ledger_entry_id");
        }
    }
}
