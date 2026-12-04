# Regenerate the synthetic example (deterministic). Run from this directory:
#   Rscript make_example.R
# pixels.csv : no header; x, y, TIC, then 24 feature intensities (F003..F026)
# mz.tsv     : header "mz"; one m/z per feature, in column order
# labels.tsv : x, y, region in the same pixel order
# Regions: 2-pixel vertical stripes of "cortex" / "medulla" so that every
# 20 x 20 tile holds >= 30 pixels of both; a disc labelled "VESSEL" is excluded.
set.seed(20261203)
nx <- 80L; ny <- 60L
grid <- expand.grid(x = seq_len(nx), y = seq_len(ny))
region <- ifelse((grid$x %/% 2L) %% 2L == 0L, "cortex", "medulla")
region[(grid$x - 40)^2 + (grid$y - 30)^2 <= 36] <- "VESSEL"
n <- nrow(grid); nf <- 24L
mz <- round(c(180.0634, 255.2330, 281.2486, 303.2330, 327.2330, 391.2843,   # up in medulla
              465.3043, 524.3717, 572.4818, 744.5538,                       # up in cortex
              seq(120, 880, length.out = 14)), 4)
grad <- 1 + 0.6 * sin(grid$x / 9) * cos(grid$y / 11)  # shared smooth pattern
base <- matrix(rgamma(n * nf, shape = 20, rate = 20 / 400), n, nf)
up_m <- 1:6; up_c <- 7:10
base[, up_m] <- base[, up_m] * grad * ifelse(region == "medulla", 2.2, 1)
base[, up_c] <- base[, up_c] * (2 - grad / 1.6) * ifelse(region == "cortex", 1.9, 1)
base[region == "VESSEL", ] <- base[region == "VESSEL", ] * 0.2
inten <- round(base, 1)
tic <- round(rowSums(inten) + rgamma(n, shape = 50, rate = 50 / 2000), 1)
out <- cbind(grid$x, grid$y, tic, inten)
write.table(out, "pixels.csv", sep = ",", row.names = FALSE, col.names = FALSE)
write.table(data.frame(mz = mz), "mz.tsv", sep = "\t", row.names = FALSE, quote = FALSE)
write.table(data.frame(x = grid$x, y = grid$y, region = region), "labels.tsv",
            sep = "\t", row.names = FALSE, quote = FALSE)
print(table(region))
