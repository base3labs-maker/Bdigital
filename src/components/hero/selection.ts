"use client"

import { useSyncExternalStore } from "react"
import { PRODUCTS } from "@/lib/products"

/*
 * Какой продукт открыт в хиро. Хранится в адресе (#airun): ссылку можно переслать,
 * кнопка «назад» закрывает панель, а после перезагрузки продукт остаётся открытым.
 */

const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())
/** запись в истории добавили мы: тогда закрыть панель значит шагнуть назад */
let pushed = false

/** Номер открытого продукта или -1 */
const read = () => {
  const slug = window.location.hash.slice(1)
  return PRODUCTS.findIndex((p) => p.slug === slug)
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    window.addEventListener("popstate", emit)
    window.addEventListener("hashchange", emit)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      window.removeEventListener("popstate", emit)
      window.removeEventListener("hashchange", emit)
    }
  }
}

export const useSelectedProduct = () => useSyncExternalStore(subscribe, read, () => -1)

export function selectProduct(index: number) {
  const current = read()
  if (index === current) return
  const url = `#${PRODUCTS[index].slug}`
  // переход между продуктами не копит историю: «назад» всегда возвращает к общему виду
  if (current < 0) {
    window.history.pushState(null, "", url)
    pushed = true
  } else {
    window.history.replaceState(null, "", url)
  }
  emit()
}

export function closeProduct() {
  if (read() < 0) return
  if (pushed) {
    pushed = false
    window.history.back()
  } else {
    window.history.replaceState(null, "", window.location.pathname + window.location.search)
    emit()
  }
}
