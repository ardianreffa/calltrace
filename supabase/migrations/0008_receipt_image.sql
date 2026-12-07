-- v0.18.0: the saver's optional screenshot (stored in the private Storage bucket receipt-images).
alter table receipts add column if not exists image_type text;
