using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Nawly.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class TransactionalOrderAndCouponHardening : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "used_count",
                table: "coupons",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "user_redemption_sequence",
                table: "coupon_redemptions",
                type: "integer",
                nullable: false,
                defaultValue: 1);

            migrationBuilder.Sql("""
                WITH numbered AS (
                    SELECT id,
                           ROW_NUMBER() OVER (PARTITION BY coupon_id, user_id ORDER BY redeemed_at, id)::int AS seq
                    FROM coupon_redemptions
                    WHERE is_deleted = false
                )
                UPDATE coupon_redemptions cr
                SET user_redemption_sequence = numbered.seq
                FROM numbered
                WHERE cr.id = numbered.id;

                UPDATE coupons c
                SET used_count = LEAST(
                    COALESCE((
                        SELECT COUNT(*)::int
                        FROM coupon_redemptions cr
                        WHERE cr.coupon_id = c.id AND cr.is_deleted = false
                    ), 0),
                    COALESCE(c.usage_limit_total, 2147483647)
                );
                """);

            migrationBuilder.AddCheckConstraint(
                name: "ck_coupons_used_count_bounds",
                table: "coupons",
                sql: "used_count >= 0 AND (usage_limit_total IS NULL OR used_count <= usage_limit_total)");

            migrationBuilder.CreateIndex(
                name: "ix_coupon_redemptions_coupon_id_user_id_user_redemption_sequen",
                table: "coupon_redemptions",
                columns: new[] { "coupon_id", "user_id", "user_redemption_sequence" },
                unique: true,
                filter: "is_deleted = false");

            migrationBuilder.AddCheckConstraint(
                name: "ck_coupon_redemptions_sequence_positive",
                table: "coupon_redemptions",
                sql: "user_redemption_sequence >= 1");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_coupons_used_count_bounds",
                table: "coupons");

            migrationBuilder.DropIndex(
                name: "ix_coupon_redemptions_coupon_id_user_id_user_redemption_sequen",
                table: "coupon_redemptions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_coupon_redemptions_sequence_positive",
                table: "coupon_redemptions");

            migrationBuilder.DropColumn(
                name: "used_count",
                table: "coupons");

            migrationBuilder.DropColumn(
                name: "user_redemption_sequence",
                table: "coupon_redemptions");
        }
    }
}
