import React, { useState, useEffect } from 'react'
import { supabase } from './supabaseClient'

export default function App() {
  const [periodo, setPeriodo] = useState('2026-12')
  const [cargando, setCargando] = useState(true)

  // ESTADOS DE DATOS
  const [ingresos, setIngresos] = useState([])
  const [ahorros, setAhorros] = useState({ Lisandro: 0, Catriel: 0 })
  const [gastosPropios, setGastosPropios] = useState([])
  const [gastosCompartidos, setGastosCompartidos] = useState([])
  const [tarjetas, setTarjetas] = useState([])
  const [consumosTarjetas, setConsumosTarjetas] = useState([])
  const [pagosEstado, setPagosEstado] = useState({})

  // FORMULARIOS
  const [nuevoGastoComp, setNuevoGastoComp] = useState({ concepto: '', monto: '' })
  const [nuevoIngreso, setNuevoIngreso] = useState({ persona: 'Catriel', descripcion: '', monto: '' })
  const [nuevoGastoPropio, setNuevoGastoPropio] = useState({ persona: 'Catriel', descripcion: '', monto: '' })
  const [nuevaTarjeta, setNuevaTarjeta] = useState({ persona: 'Catriel', nombre: '' })
  
  // CONSUMO TARJETA
  const [nuevoConsumo, setNuevoConsumo] = useState({
    realiza: 'Catriel',
    tarjetaId: '',
    descripcion: '',
    montoCuota: '',
    cuotaInicial: 1,
    totalCuotas: 1,
    quienPagaOption: 'Catriel',
    quienPagaOtro: ''
  })

  useEffect(() => {
    cargarTodo()
    const channel = supabase
      .channel('schema-db-changes')
      .on('postgres_changes', { event: '*', schema: 'public' }, () => cargarTodo())
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [periodo])

  const cargarTodo = async () => {
    setCargando(true)
    try {
      const { data: gComp } = await supabase.from('gastos_compartidos').select('*').order('id', { ascending: true })
      setGastosCompartidos(gComp || [])

      const { data: ing } = await supabase.from('ingresos').select('*').order('id', { ascending: true })
      setIngresos(ing || [])

      const { data: gProp } = await supabase.from('gastos_propios').select('*').order('id', { ascending: true })
      setGastosPropios(gProp || [])

      const { data: tarj } = await supabase.from('tarjetas').select('*').order('id', { ascending: true })
      setTarjetas(tarj || [])

      const { data: cons } = await supabase.from('consumos_tarjetas').select('*').order('id', { ascending: true })
      setConsumosTarjetas(cons || [])

      const { data: aho } = await supabase.from('ahorros').select('*')
      if (aho) {
        const lis = aho.find(a => a.persona === 'Lisandro')?.monto || 0
        const cat = aho.find(a => a.persona === 'Catriel')?.monto || 0
        setAhorros({ Lisandro: lis, Catriel: cat })
      }
    } catch (e) {
      console.error(e)
    } finally {
      setCargando(false)
    }
  }

  // RESOLVER GASTOS FIJOS VIGENTES PARA UN PERÍODO SIN PISAR HISTORIAL ANTERIOR
  // Agrupa por clave (concepto o persona+descripcion) y toma el registro del período actual,
  // o en su defecto el más reciente anterior o igual a `periodo`.
  const resolverVigentes = (lista, periodoActual, getClave) => {
    const grupos = new Map()

    for (const item of lista) {
      const clave = getClave(item)
      if (!grupos.has(clave)) grupos.set(clave, [])
      grupos.get(clave).push(item)
    }

    const resultado = []

    for (const [, itemsGrupo] of grupos.entries()) {
      // 1. Si existe un registro exacto para el período actual, ganan esos
      const exactos = itemsGrupo.filter(i => i.periodo === periodoActual)
      if (exactos.length > 0) {
        resultado.push(...exactos)
        continue
      }

      // 2. Si no, buscar registros sin período o de un período <= periodoActual
      const candidatos = itemsGrupo.filter(i => !i.periodo || i.periodo <= periodoActual)
      if (candidatos.length === 0) continue

      // Ordenar por período (los que tienen período más alto primero, luego por id más alto)
      candidatos.sort((a, b) => {
        const pa = a.periodo || ''
        const pb = b.periodo || ''
        if (pa !== pb) return pb.localeCompare(pa)
        return Number(b.id) - Number(a.id)
      })

      resultado.push(candidatos[0])
    }

    return resultado
  }

  // CÁLCULO DINÁMICO DE CUOTAS
  const calcularCuotaMes = (consumo) => {
    if (!consumo.periodo) return { cuotaActual: consumo.cuota_actual || 1, activa: true }
    
    const [yearInicio, monthInicio] = consumo.periodo.split('-').map(Number)
    const [yearActual, monthActual] = periodo.split('-').map(Number)
    
    const diffMeses = (yearActual - yearInicio) * 12 + (monthActual - monthInicio)
    const cuotaCalculada = (consumo.cuota_actual || 1) + diffMeses

    const activa = cuotaCalculada >= 1 && cuotaCalculada <= consumo.total_cuotas
    return { cuotaActual: cuotaCalculada, activa }
  }

  // MANEJO DE ESTADO DE PAGO INDIVIDUAL
  const togglePagoIndividual = (tipo, id, persona = 'general') => {
    const key = `${tipo}_${id}_${persona}_${periodo}`
    setPagosEstado(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const estaPagadoIndividual = (tipo, id, persona = 'general') => {
    return !!pagosEstado[`${tipo}_${id}_${persona}_${periodo}`]
  }

  // ACCIONES SUPABASE
  const agregarGastoComp = async (e) => {
    e.preventDefault()
    const montoNum = parseFloat(nuevoGastoComp.monto)
    if (!nuevoGastoComp.concepto.trim() || isNaN(montoNum)) return

    const { error } = await supabase.from('gastos_compartidos').insert([{
      concepto: nuevoGastoComp.concepto.trim(),
      monto: montoNum,
      periodo
    }])

    if (error) {
      alert('Error al guardar en Supabase (gastos_compartidos): ' + error.message)
      console.error(error)
      return
    }

    setNuevoGastoComp({ concepto: '', monto: '' })
    cargarTodo()
  }

  // Al editar un gasto fijo (compartido o propio), si pertenece a un mes anterior o no tiene período,
  // creamos una nueva versión para `periodo` para no alterar el historial de meses pasados.
  const editarGastoFijoEnPeriodo = async (tabla, item, campoActual) => {
    const valorActual = item[campoActual]
    const nuevoValor = prompt(`Editar ${campoActual} para ${periodo}:`, valorActual)
    if (nuevoValor === null || nuevoValor === '') return
    const valorParsed = !isNaN(nuevoValor) ? parseFloat(nuevoValor) : nuevoValor

    if (item.periodo === periodo) {
      const { error } = await supabase.from(tabla).update({ [campoActual]: valorParsed }).eq('id', item.id)
      if (error) {
        alert(`Error al editar en ${tabla}: ` + error.message)
        return
      }
    } else {
      // Clonar el registro con el nuevo valor y asignarlo al período actual
      const { id, created_at, ...resto } = item
      const nuevoRegistro = {
        ...resto,
        [campoActual]: valorParsed,
        periodo
      }
      const { error } = await supabase.from(tabla).insert([nuevoRegistro])
      if (error) {
        alert(`Error al crear versión para ${periodo} en ${tabla}: ` + error.message)
        return
      }
    }

    cargarTodo()
  }

  const borrarItem = async (tabla, id) => {
    const { error } = await supabase.from(tabla).delete().eq('id', id)
    if (error) {
      alert(`Error al eliminar de ${tabla}: ` + error.message)
    }
    cargarTodo()
  }

  const editarItemPrompt = async (tabla, id, campoActual, valorActual) => {
    const nuevoValor = prompt(`Editar ${campoActual}:`, valorActual)
    if (nuevoValor === null || nuevoValor === '') return
    const valorParsed = !isNaN(nuevoValor) ? parseFloat(nuevoValor) : nuevoValor

    const { error } = await supabase.from(tabla).update({ [campoActual]: valorParsed }).eq('id', id)
    if (error) {
      alert(`Error al editar en ${tabla}: ` + error.message)
    }
    cargarTodo()
  }

  const agregarIngreso = async (e) => {
    e.preventDefault()
    const montoNum = parseFloat(nuevoIngreso.monto)
    if (!nuevoIngreso.descripcion.trim() || isNaN(montoNum)) return

    const { error } = await supabase.from('ingresos').insert([{
      persona: nuevoIngreso.persona,
      descripcion: nuevoIngreso.descripcion.trim(),
      monto: montoNum,
      periodo
    }])

    if (error) {
      alert('Error al guardar ingreso: ' + error.message)
      return
    }

    setNuevoIngreso({ persona: nuevoIngreso.persona, descripcion: '', monto: '' })
    cargarTodo()
  }

  const agregarGastoPropio = async (e) => {
    e.preventDefault()
    const montoNum = parseFloat(nuevoGastoPropio.monto)
    if (!nuevoGastoPropio.descripcion.trim() || isNaN(montoNum)) return

    const { error } = await supabase.from('gastos_propios').insert([{
      persona: nuevoGastoPropio.persona,
      descripcion: nuevoGastoPropio.descripcion.trim(),
      monto: montoNum,
      periodo
    }])

    if (error) {
      alert('Error al guardar gasto propio: ' + error.message)
      return
    }

    setNuevoGastoPropio({ persona: nuevoGastoPropio.persona, descripcion: '', monto: '' })
    cargarTodo()
  }

  const agregarTarjeta = async (e) => {
    e.preventDefault()
    if (!nuevaTarjeta.nombre.trim()) return
    const { error } = await supabase.from('tarjetas').insert([{ persona: nuevaTarjeta.persona, nombre: nuevaTarjeta.nombre.trim() }])
    if (error) {
      alert('Error al crear tarjeta: ' + error.message)
      return
    }
    setNuevaTarjeta({ persona: nuevaTarjeta.persona, nombre: '' })
    cargarTodo()
  }

  const agregarConsumo = async (e) => {
    e.preventDefault()
    const montoNum = parseFloat(nuevoConsumo.montoCuota)
    if (!nuevoConsumo.tarjetaId || isNaN(montoNum)) return
    
    const quienPagaFinal = nuevoConsumo.quienPagaOption === 'Otro' 
      ? `Otro (${nuevoConsumo.quienPagaOtro.trim() || 'Familiar'})` 
      : nuevoConsumo.quienPagaOption

    const { error } = await supabase.from('consumos_tarjetas').insert([{
      tarjeta_id: parseInt(nuevoConsumo.tarjetaId),
      realiza: nuevoConsumo.realiza,
      descripcion: nuevoConsumo.descripcion.trim() || 'Gasto Tarjeta',
      monto_cuota: montoNum,
      cuota_actual: parseInt(nuevoConsumo.cuotaInicial) || 1,
      total_cuotas: parseInt(nuevoConsumo.totalCuotas) || 1,
      quien_paga: quienPagaFinal,
      periodo
    }])

    if (error) {
      alert('Error al guardar consumo de tarjeta: ' + error.message)
      return
    }

    setNuevoConsumo({ ...nuevoConsumo, descripcion: '', montoCuota: '' })
    cargarTodo()
  }

  const guardarAhorro = async (persona, monto) => {
    const { error } = await supabase.from('ahorros').upsert([{ persona, monto: parseFloat(monto) || 0 }], { onConflict: 'persona' })
    if (error) {
      alert('Error al guardar ahorro: ' + error.message)
    }
    cargarTodo()
  }

  // CONSUMOS ACTIVOS DEL MES
  const consumosActivosMes = consumosTarjetas.map(c => {
    const { cuotaActual, activa } = calcularCuotaMes(c)
    return { ...c, cuotaCalculada: cuotaActual, activa }
  }).filter(c => c.activa)

  // GASTOS COMPARTIDOS VIGENTES DEL PERÍODO (Hereda de meses anteriores pero no pisa historial al editar)
  const gastosCompartidosVigentes = resolverVigentes(
    gastosCompartidos,
    periodo,
    (g) => (g.concepto || '').trim().toLowerCase()
  )
  const totalCompartidos = gastosCompartidosVigentes.reduce((acc, item) => acc + Number(item.monto), 0)
  const mitadCompartidos = totalCompartidos / 2

  // INGRESOS
  const ingLisandro = ingresos.filter(i => i.persona === 'Lisandro' && i.periodo === periodo)
  const ingCatriel = ingresos.filter(i => i.persona === 'Catriel' && i.periodo === periodo)
  const totalIngLisandro = ingLisandro.reduce((acc, i) => acc + Number(i.monto), 0)
  const totalIngCatriel = ingCatriel.reduce((acc, i) => acc + Number(i.monto), 0)

  // GASTOS PROPIOS VIGENTES DEL PERÍODO (Hereda de meses anteriores pero no pisa historial al editar)
  const gastosPropiosVigentes = resolverVigentes(
    gastosPropios,
    periodo,
    (g) => `${g.persona}__${(g.descripcion || '').trim().toLowerCase()}`
  )
  const gPropLisandro = gastosPropiosVigentes.filter(g => g.persona === 'Lisandro')
  const gPropCatriel = gastosPropiosVigentes.filter(g => g.persona === 'Catriel')
  const totalGPropLisandro = gPropLisandro.reduce((acc, g) => acc + Number(g.monto), 0)
  const totalGPropCatriel = gPropCatriel.reduce((acc, g) => acc + Number(g.monto), 0)

  // TARJETAS
  const tarjLisandro = tarjetas.filter(t => t.persona === 'Lisandro')
  const tarjCatriel = tarjetas.filter(t => t.persona === 'Catriel')
  const tarjetasParaForm = tarjetas.filter(t => t.persona === nuevoConsumo.realiza)

  // CONSUMOS DE TARJETAS PROPIOS
  const consumosLisandroPropio = consumosActivosMes.filter(c => {
    const perteneceALisandro = tarjLisandro.some(t => t.id === c.tarjeta_id)
    return perteneceALisandro && c.quien_paga === 'Lisandro'
  }).reduce((acc, c) => acc + Number(c.monto_cuota), 0)

  const consumosCatrielPropio = consumosActivosMes.filter(c => {
    const perteneceACatriel = tarjCatriel.some(t => t.id === c.tarjeta_id)
    return perteneceACatriel && c.quien_paga === 'Catriel'
  }).reduce((acc, c) => acc + Number(c.monto_cuota), 0)

  // CONSUMOS DE TARJETAS COMPARTIDOS
  const tarjCompLisandro = consumosActivosMes.filter(c => {
    const perteneceALisandro = tarjLisandro.some(t => t.id === c.tarjeta_id)
    return perteneceALisandro && c.quien_paga === 'Compartido'
  }).reduce((acc, c) => acc + Number(c.monto_cuota), 0)

  const tarjCompCatriel = consumosActivosMes.filter(c => {
    const perteneceACatriel = tarjCatriel.some(t => t.id === c.tarjeta_id)
    return perteneceACatriel && c.quien_paga === 'Compartido'
  }).reduce((acc, c) => acc + Number(c.monto_cuota), 0)

  const totalTarjComp = tarjCompLisandro + tarjCompCatriel
  const mitadTarjComp = totalTarjComp / 2

  // LIQUIDACIÓN DE TARJETAS COMPARTIDAS
  const diffTarjComp = tarjCompLisandro - tarjCompCatriel
  const debeMonto = Math.abs(diffTarjComp) / 2
  let quienDebeTexto = '¡Las tarjetas compartidas están 100% al día!'
  if (diffTarjComp > 0) {
    quienDebeTexto = `Catriel le debe $${debeMonto.toLocaleString()} a Lisandro`
  } else if (diffTarjComp < 0) {
    quienDebeTexto = `Lisandro le debe $${debeMonto.toLocaleString()} a Catriel`
  }

  // GASTOS TOTALES = Gastos Propios + 50% Gastos Compartidos Casa + Consumos Propios Tarjeta + 50% Consumos Compartidos Tarjeta
  const gastosTotalesLisandro = totalGPropLisandro + mitadCompartidos + consumosLisandroPropio + mitadTarjComp
  const gastosTotalesCatriel = totalGPropCatriel + mitadCompartidos + consumosCatrielPropio + mitadTarjComp

  // DISPONIBLE = Ingresos - Gastos Totales - Ahorro
  const dispLisandro = totalIngLisandro - gastosTotalesLisandro - ahorros.Lisandro
  const dispCatriel = totalIngCatriel - gastosTotalesCatriel - ahorros.Catriel

  const pagadoLiquidacionTarj = estaPagadoIndividual('liquidacion', 'tarjetas_comp')

  return (
    <div style={styles.appWrapper}>
      <div style={styles.appContainer}>
        
        {/* ENCABEZADO */}
        <div style={styles.topHeader}>
          <div>
            <h1 style={styles.title}>🏠 Dashboard Financiero del Hogar</h1>
            <p style={styles.subtitle}>Vista Dividida: Lisandro (Izq) | Compartido (Centro) | Catriel (Der)</p>
          </div>
          <div style={styles.periodSelector}>
            <span>📅 Período:</span>
            <input
              type="month"
              value={periodo}
              onChange={(e) => setPeriodo(e.target.value)}
              style={styles.inputMonth}
            />
          </div>
        </div>

        {/* ESTRUCTURA DE 3 COLUMNAS */}
        <div style={styles.mainGrid}>
          
          {/* COLUMNA LISANDRO */}
          <div style={styles.columnBlue}>
            <div style={styles.headerBlue}>
              <h2>👤 LISANDRO</h2>
            </div>
            
            <div style={styles.subGrid}>
              <div style={styles.boxLightBlue}>
                <span style={styles.boxTitle}>💵 INGRESOS</span>
                <p style={styles.totText}>Tot: ${totalIngLisandro.toLocaleString()}</p>
                {ingLisandro.map(i => (
                  <div key={i.id} style={styles.itemDesglosado}>
                    <span>{i.descripcion}: <strong>${Number(i.monto).toLocaleString()}</strong></span>
                    <div>
                      <button onClick={() => editarItemPrompt('ingresos', i.id, 'monto', i.monto)} style={styles.btnIcon}>✏️</button>
                      <button onClick={() => borrarItem('ingresos', i.id)} style={styles.btnIcon}>🗑️</button>
                    </div>
                  </div>
                ))}
              </div>
              <div style={styles.boxLightBlue}>
                <span style={styles.boxTitle}>🐷 AHORRO</span>
                <p style={{ ...styles.montoText, color: '#0284c7' }}>${ahorros.Lisandro.toLocaleString()}</p>
                <input
                  type="number"
                  placeholder="Editar $"
                  style={styles.inputMini}
                  onBlur={(e) => guardarAhorro('Lisandro', e.target.value)}
                />
              </div>
            </div>

            {/* GASTOS PROPIOS LISANDRO */}
            <div style={{ ...styles.boxLightBlue, marginTop: '8px' }}>
              <span style={styles.boxTitle}>GASTOS PROPIOS LISANDRO ({periodo})</span>
              {gPropLisandro.length === 0 ? (
                <p style={styles.emptyText}>Sin gastos propios</p>
              ) : (
                gPropLisandro.map(g => {
                  const pagado = estaPagadoIndividual('gpropio', g.id)
                  return (
                    <div key={g.id} style={styles.itemDesglosado}>
                      <span style={{ textDecoration: pagado ? 'line-through' : 'none', opacity: pagado ? 0.6 : 1 }}>
                        {g.descripcion}: <strong>${Number(g.monto).toLocaleString()}</strong>
                      </span>
                      <div>
                        <button
                          onClick={() => togglePagoIndividual('gpropio', g.id)}
                          style={{ ...styles.btnBadge, backgroundColor: pagado ? '#22c55e' : '#f59e0b' }}
                        >
                          {pagado ? '✅ Pagado' : '⏳ Pendiente'}
                        </button>
                        <button onClick={() => editarGastoFijoEnPeriodo('gastos_propios', g, 'monto')} style={styles.btnIcon}>✏️</button>
                        <button onClick={() => borrarItem('gastos_propios', g.id)} style={styles.btnIcon}>🗑️</button>
                      </div>
                    </div>
                  )
                })
              )}
              <p style={{ textAlign: 'right', marginTop: '6px', fontSize: '12px', fontWeight: 'bold' }}>
                Subtotal Propio: ${totalGPropLisandro.toLocaleString()}
              </p>
            </div>

            {/* TARJETAS LISANDRO */}
            <div style={styles.cardGroupTitle}>💳 Tarjetas de Lisandro</div>
            {tarjLisandro.length === 0 ? (
              <p style={styles.emptyText}>Sin tarjetas registradas</p>
            ) : (
              tarjLisandro.map(t => {
                const consumosEstaTarjeta = consumosActivosMes.filter(c => c.tarjeta_id === t.id)
                const totalResumen = consumosEstaTarjeta.reduce((acc, c) => acc + Number(c.monto_cuota), 0)
                return (
                  <div key={t.id} style={styles.cardItemBlue}>
                    <div style={styles.rowFlexTableHeader}>
                      <span>💳 <strong>{t.nombre}</strong></span>
                      <div>
                        <button onClick={() => editarItemPrompt('tarjetas', t.id, 'nombre', t.nombre)} style={styles.btnIcon}>✏️</button>
                        <button onClick={() => borrarItem('tarjetas', t.id)} style={styles.btnIcon}>🗑️</button>
                      </div>
                    </div>

                    <table style={styles.tableTarjeta}>
                      <thead>
                        <tr>
                          <th>Detalle</th>
                          <th style={{ textAlign: 'right' }}>Monto</th>
                          <th style={{ textAlign: 'center' }}>Cuota</th>
                          <th style={{ textAlign: 'center' }}>Quién</th>
                          <th style={{ textAlign: 'center' }}>Estado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {consumosEstaTarjeta.length === 0 ? (
                          <tr><td colSpan="5" style={{ textAlign: 'center', color: '#94a3b8' }}>Sin consumos este mes</td></tr>
                        ) : (
                          consumosEstaTarjeta.map(c => {
                            const pagado = estaPagadoIndividual('consumo', c.id)
                            return (
                              <tr key={c.id} style={{ opacity: pagado ? 0.6 : 1 }}>
                                <td>{c.descripcion}</td>
                                <td style={{ textAlign: 'right', fontWeight: 'bold' }}>${Number(c.monto_cuota).toLocaleString()}</td>
                                <td style={{ textAlign: 'center' }}>{c.cuotaCalculada}/{c.total_cuotas}</td>
                                <td style={{ textAlign: 'center' }}>{c.quien_paga}</td>
                                <td style={{ textAlign: 'center' }}>
                                  <button
                                    onClick={() => togglePagoIndividual('consumo', c.id)}
                                    style={{ ...styles.btnBadgeMini, backgroundColor: pagado ? '#22c55e' : '#f59e0b' }}
                                  >
                                    {pagado ? '✅' : '⏳'}
                                  </button>
                                  <button onClick={() => borrarItem('consumos_tarjetas', c.id)} style={styles.btnIcon}>🗑️</button>
                                </td>
                              </tr>
                            )
                          })
                        )}
                      </tbody>
                    </table>

                    <p style={{ fontSize: '11px', margin: '6px 0 0 0', color: '#0284c7', textAlign: 'left', fontWeight: 'bold' }}>
                      Total Resumen Mes: ${totalResumen.toLocaleString()}
                    </p>
                  </div>
                )
              })
            )}
          </div>

          {/* COLUMNA CENTRAL (COMPARTIDO) */}
          <div style={styles.columnYellow}>
            <div style={styles.headerYellow}>
              <h2>🤝 GASTOS COMPARTIDOS (50 / 50)</h2>
            </div>
            
            {/* TABLA DE GASTOS COMPARTIDOS */}
            <table style={styles.tableYellowColumna}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: '6px' }}>Descripción</th>
                  <th style={{ textAlign: 'right', padding: '6px' }}>Total</th>
                  <th style={{ textAlign: 'center', padding: '6px' }}>Lisandro (50%)</th>
                  <th style={{ textAlign: 'center', padding: '6px' }}>Catriel (50%)</th>
                  <th style={{ textAlign: 'center', padding: '6px' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {gastosCompartidosVigentes.map(g => {
                  const montoTotal = Number(g.monto)
                  const mitad = montoTotal / 2
                  const pagadoLisandro = estaPagadoIndividual('gcomp', g.id, 'Lisandro')
                  const pagadoCatriel = estaPagadoIndividual('gcomp', g.id, 'Catriel')

                  return (
                    <tr key={g.id} style={{ borderBottom: '1px dashed #fde047' }}>
                      <td style={{ fontWeight: 'bold', padding: '6px' }}>{g.concepto}</td>
                      <td style={{ textAlign: 'right', color: '#b45309', fontWeight: 'bold', padding: '6px' }}>
                        ${montoTotal.toLocaleString()}
                      </td>
                      
                      <td style={{ textAlign: 'center', padding: '6px' }}>
                        <span style={{ textDecoration: pagadoLisandro ? 'line-through' : 'none', opacity: pagadoLisandro ? 0.6 : 1, display: 'block', fontSize: '11px' }}>
                          ${mitad.toLocaleString()}
                        </span>
                        <button
                          onClick={() => togglePagoIndividual('gcomp', g.id, 'Lisandro')}
                          style={{ ...styles.btnBadgeMini, backgroundColor: pagadoLisandro ? '#22c55e' : '#f59e0b', marginTop: '2px' }}
                        >
                          {pagadoLisandro ? '✅ Pagado' : '⏳ Pendiente'}
                        </button>
                      </td>

                      <td style={{ textAlign: 'center', padding: '6px' }}>
                        <span style={{ textDecoration: pagadoCatriel ? 'line-through' : 'none', opacity: pagadoCatriel ? 0.6 : 1, display: 'block', fontSize: '11px' }}>
                          ${mitad.toLocaleString()}
                        </span>
                        <button
                          onClick={() => togglePagoIndividual('gcomp', g.id, 'Catriel')}
                          style={{ ...styles.btnBadgeMini, backgroundColor: pagadoCatriel ? '#22c55e' : '#f59e0b', marginTop: '2px' }}
                        >
                          {pagadoCatriel ? '✅ Pagado' : '⏳ Pendiente'}
                        </button>
                      </td>

                      <td style={{ textAlign: 'center', padding: '6px' }}>
                        <button onClick={() => editarGastoFijoEnPeriodo('gastos_compartidos', g, 'monto')} style={styles.btnIcon}>✏️</button>
                        <button onClick={() => borrarItem('gastos_compartidos', g.id)} style={styles.btnIcon}>🗑️</button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>

            <div style={styles.summaryYellowBox}>
              <div style={styles.rowFlex}>
                <span>Total Compartidos:</span>
                <strong>${totalCompartidos.toLocaleString()}</strong>
              </div>
              <div style={{ ...styles.rowFlex, color: '#b45309', marginTop: '2px' }}>
                <span>Corresponde a CADA UNO (50%):</span>
                <strong>${mitadCompartidos.toLocaleString()}</strong>
              </div>
            </div>

            <form onSubmit={agregarGastoComp} style={{ ...styles.rowFlex, gap: '4px', marginTop: '8px' }}>
              <input
                type="text"
                placeholder="Ej: Alquiler"
                value={nuevoGastoComp.concepto}
                onChange={e => setNuevoGastoComp({ ...nuevoGastoComp, concepto: e.target.value })}
                style={styles.inputFlex}
              />
              <input
                type="number"
                placeholder="$ Total"
                value={nuevoGastoComp.monto}
                onChange={e => setNuevoGastoComp({ ...nuevoGastoComp, monto: e.target.value })}
                style={{ ...styles.inputFlex, maxWidth: '80px' }}
              />
              <button type="submit" style={styles.btnOrange}>+</button>
            </form>

            {/* BALANCE NETO DEL MES */}
            <div style={{ ...styles.balanceNetoCard, marginTop: '16px' }}>
              <h3 style={{ textAlign: 'center', margin: '0 0 8px 0', fontSize: '14px', color: '#0f172a' }}>💰 BALANCE NETO DEL MES</h3>
              <div style={styles.rowFlex}>
                
                {/* LISANDRO */}
                <div style={styles.balanceColBlue}>
                  <h4 style={{ color: '#0284c7', margin: 0, fontSize: '12px' }}>LISANDRO</h4>
                  <p style={{ margin: '2px 0', fontSize: '11px' }}>Ingresos: <strong>${totalIngLisandro.toLocaleString()}</strong></p>
                  <p style={{ margin: '2px 0', fontSize: '11px' }}>Gastos Totales: <strong>${gastosTotalesLisandro.toLocaleString()}</strong></p>
                  <p style={{ margin: '2px 0', fontSize: '11px' }}>Ahorros: <strong>${ahorros.Lisandro.toLocaleString()}</strong></p>
                  <p style={{ margin: '4px 0 0 0', fontSize: '12px', borderTop: '1px dashed #38bdf8', paddingTop: '4px' }}>
                    DISPONIBLE: <strong style={{ color: dispLisandro < 0 ? '#ef4444' : '#22c55e' }}>${dispLisandro.toLocaleString()}</strong>
                  </p>
                </div>

                {/* CATRIEL */}
                <div style={styles.balanceColGreen}>
                  <h4 style={{ color: '#16a34a', margin: 0, fontSize: '12px' }}>CATRIEL</h4>
                  <p style={{ margin: '2px 0', fontSize: '11px' }}>Ingresos: <strong>${totalIngCatriel.toLocaleString()}</strong></p>
                  <p style={{ margin: '2px 0', fontSize: '11px' }}>Gastos Totales: <strong>${gastosTotalesCatriel.toLocaleString()}</strong></p>
                  <p style={{ margin: '2px 0', fontSize: '11px' }}>Ahorros: <strong>${ahorros.Catriel.toLocaleString()}</strong></p>
                  <p style={{ margin: '4px 0 0 0', fontSize: '12px', borderTop: '1px dashed #4ade80', paddingTop: '4px' }}>
                    DISPONIBLE: <strong style={{ color: dispCatriel < 0 ? '#ef4444' : '#22c55e' }}>${dispCatriel.toLocaleString()}</strong>
                  </p>
                </div>

              </div>
            </div>

            {/* GASTOS TARJETAS COMPARTIDOS */}
            <div style={{ marginTop: '16px', borderTop: '1px solid #fde047', paddingTop: '10px' }}>
              <h4 style={{ margin: '0 0 8px 0', fontSize: '13px', color: '#854d0e' }}>💳 Gastos Tarjetas Compartidos</h4>
              <div style={styles.infoRowLightBlue}>
                <span>En tarjetas de Lisandro:</span>
                <strong>${tarjCompLisandro.toLocaleString()}</strong>
              </div>
              <div style={{ ...styles.infoRowLightGreen, marginTop: '4px' }}>
                <span>En tarjetas de Catriel:</span>
                <strong>${tarjCompCatriel.toLocaleString()}</strong>
              </div>
              <div style={styles.infoRowLightYellow}>
                <span>Corresponde pagar a CADA UNO (50%):</span>
                <strong>${mitadTarjComp.toLocaleString()}</strong>
              </div>

              {/* LIQUIDACIÓN DE DEUDA ENTRE AMBOS */}
              <div style={styles.statusBoxDeuda}>
                <p style={{ margin: '0 0 4px 0', fontSize: '12px', fontWeight: 'bold', color: '#0f172a' }}>
                  ⚖️ LIQUIDACIÓN DE TARJETAS COMPARTIDAS
                </p>
                <p style={{ margin: '0 0 6px 0', fontSize: '12px', color: diffTarjComp === 0 ? '#16a34a' : '#d97706', fontWeight: 'bold' }}>
                  {quienDebeTexto}
                </p>
                {diffTarjComp !== 0 && (
                  <button
                    onClick={() => togglePagoIndividual('liquidacion', 'tarjetas_comp')}
                    style={{ ...styles.btnBadge, backgroundColor: pagadoLiquidacionTarj ? '#22c55e' : '#f59e0b', fontSize: '11px', padding: '4px 8px' }}
                  >
                    {pagadoLiquidacionTarj ? '✅ Liquidación Pagada' : '⏳ Marca como Pagado'}
                  </button>
                )}
              </div>
            </div>

            {/* PLATA REAL A SEPARAR DEL BOLSILLO POR TARJETA */}
            <div style={{ marginTop: '16px', borderTop: '1px solid #fde047', paddingTop: '10px' }}>
              <h4 style={{ margin: '0 0 8px 0', fontSize: '14px', color: '#0f172a', fontWeight: 'bold' }}>
                🏦 Plata Real a Separar del Bolsillo por Tarjeta
              </h4>
              <div style={styles.grid2Col}>
                
                {/* LISANDRO */}
                <div style={styles.boxCargoJustoBlue}>
                  <h5 style={{ margin: '0 0 6px 0', fontSize: '12px', color: '#0369a1', borderBottom: '1px solid #bae6fd', paddingBottom: '4px' }}>
                    TARJETAS DE LISANDRO
                  </h5>
                  {tarjLisandro.length === 0 ? (
                    <p style={styles.emptyText}>Sin tarjetas</p>
                  ) : (
                    tarjLisandro.map((t, idx) => {
                      const consumosTarjeta = consumosActivosMes.filter(c => c.tarjeta_id === t.id)
                      const totalResumen = consumosTarjeta.reduce((acc, c) => acc + Number(c.monto_cuota), 0)
                      
                      const totalOtros = consumosTarjeta
                        .filter(c => c.quien_paga.startsWith('Otro'))
                        .reduce((acc, c) => acc + Number(c.monto_cuota), 0)

                      const netoRecibeLisandro = (diffTarjComp > 0 && idx === 0) ? debeMonto : 0
                      const delBolsilloLisandro = Math.max(0, totalResumen - netoRecibeLisandro - totalOtros)

                      return (
                        <div key={t.id} style={{ marginBottom: '8px', borderBottom: '1px dashed #bae6fd', paddingBottom: '4px' }}>
                          <div style={styles.rowFlexCargo}>
                            <span style={{ fontWeight: 'bold' }}>{t.nombre}:</span>
                            <strong>${totalResumen.toLocaleString()} (Total Banco)</strong>
                          </div>
                          <div style={{ fontSize: '11px', color: '#0284c7', marginTop: '2px', fontWeight: 'bold' }}>
                            👉 Lisandro pone del bolsillo: ${delBolsilloLisandro.toLocaleString()}
                          </div>
                          {netoRecibeLisandro > 0 && (
                            <div style={{ fontSize: '10px', color: '#475569' }}>
                              (Catriel le transfiere en mano: ${netoRecibeLisandro.toLocaleString()})
                            </div>
                          )}
                          {consumosTarjeta.filter(c => c.quien_paga.startsWith('Otro')).map(o => (
                            <div key={o.id} style={{ fontSize: '10px', color: '#d97706', marginTop: '1px', fontWeight: 'bold' }}>
                              👤 {o.quien_paga.replace('Otro (', '').replace(')', '').toUpperCase()} te debe: ${Number(o.monto_cuota).toLocaleString()}
                            </div>
                          ))}
                        </div>
                      )
                    })
                  )}
                </div>

                {/* CATRIEL */}
                <div style={styles.boxCargoJustoGreen}>
                  <h5 style={{ margin: '0 0 6px 0', fontSize: '12px', color: '#15803d', borderBottom: '1px solid #bbf7d0', paddingBottom: '4px' }}>
                    TARJETAS DE CATRIEL
                  </h5>
                  {tarjCatriel.length === 0 ? (
                    <p style={styles.emptyText}>Sin tarjetas</p>
                  ) : (
                    tarjCatriel.map((t, idx) => {
                      const consumosTarjeta = consumosActivosMes.filter(c => c.tarjeta_id === t.id)
                      const totalResumen = consumosTarjeta.reduce((acc, c) => acc + Number(c.monto_cuota), 0)

                      const totalOtros = consumosTarjeta
                        .filter(c => c.quien_paga.startsWith('Otro'))
                        .reduce((acc, c) => acc + Number(c.monto_cuota), 0)

                      const netoRecibeCatriel = (diffTarjComp < 0 && idx === 0) ? debeMonto : 0
                      const delBolsilloCatriel = Math.max(0, totalResumen - netoRecibeCatriel - totalOtros)

                      return (
                        <div key={t.id} style={{ marginBottom: '8px', borderBottom: '1px dashed #bbf7d0', paddingBottom: '4px' }}>
                          <div style={styles.rowFlexCargo}>
                            <span style={{ fontWeight: 'bold' }}>{t.nombre}:</span>
                            <strong>${totalResumen.toLocaleString()} (Total Banco)</strong>
                          </div>
                          <div style={{ fontSize: '11px', color: '#16a34a', marginTop: '2px', fontWeight: 'bold' }}>
                            👉 Catriel pone del bolsillo: ${delBolsilloCatriel.toLocaleString()}
                          </div>
                          {netoRecibeCatriel > 0 && (
                            <div style={{ fontSize: '10px', color: '#475569' }}>
                              (Lisandro le transfiere en mano: ${netoRecibeCatriel.toLocaleString()})
                            </div>
                          )}
                          {consumosTarjeta.filter(c => c.quien_paga.startsWith('Otro')).map(o => (
                            <div key={o.id} style={{ fontSize: '10px', color: '#d97706', marginTop: '1px', fontWeight: 'bold' }}>
                              👤 {o.quien_paga.replace('Otro (', '').replace(')', '').toUpperCase()} te debe: ${Number(o.monto_cuota).toLocaleString()}
                            </div>
                          ))}
                        </div>
                      )
                    })
                  )}
                </div>

              </div>
            </div>

          </div>

          {/* COLUMNA CATRIEL */}
          <div style={styles.columnGreen}>
            <div style={styles.headerGreen}>
              <h2>👤 CATRIEL</h2>
            </div>
            
            <div style={styles.subGrid}>
              <div style={styles.boxLightGreen}>
                <span style={styles.boxTitle}>💵 INGRESOS</span>
                <p style={styles.totText}>Tot: ${totalIngCatriel.toLocaleString()}</p>
                {ingCatriel.map(i => (
                  <div key={i.id} style={styles.itemDesglosado}>
                    <span>{i.descripcion}: <strong>${Number(i.monto).toLocaleString()}</strong></span>
                    <div>
                      <button onClick={() => editarItemPrompt('ingresos', i.id, 'monto', i.monto)} style={styles.btnIcon}>✏️</button>
                      <button onClick={() => borrarItem('ingresos', i.id)} style={styles.btnIcon}>🗑️</button>
                    </div>
                  </div>
                ))}
              </div>
              <div style={styles.boxLightGreen}>
                <span style={styles.boxTitle}>🐷 AHORRO</span>
                <p style={{ ...styles.montoText, color: '#16a34a' }}>${ahorros.Catriel.toLocaleString()}</p>
                <input
                  type="number"
                  placeholder="Editar $"
                  style={styles.inputMini}
                  onBlur={(e) => guardarAhorro('Catriel', e.target.value)}
                />
              </div>
            </div>

            {/* GASTOS PROPIOS CATRIEL */}
            <div style={{ ...styles.boxLightGreen, marginTop: '8px' }}>
              <span style={styles.boxTitle}>GASTOS PROPIOS CATRIEL ({periodo})</span>
              {gPropCatriel.length === 0 ? (
                <p style={styles.emptyText}>Sin gastos propios</p>
              ) : (
                gPropCatriel.map(g => {
                  const pagado = estaPagadoIndividual('gpropio', g.id)
                  return (
                    <div key={g.id} style={styles.itemDesglosado}>
                      <span style={{ textDecoration: pagado ? 'line-through' : 'none', opacity: pagado ? 0.6 : 1 }}>
                        {g.descripcion}: <strong>${Number(g.monto).toLocaleString()}</strong>
                      </span>
                      <div>
                        <button
                          onClick={() => togglePagoIndividual('gpropio', g.id)}
                          style={{ ...styles.btnBadge, backgroundColor: pagado ? '#22c55e' : '#f59e0b' }}
                        >
                          {pagado ? '✅ Pagado' : '⏳ Pendiente'}
                        </button>
                        <button onClick={() => editarGastoFijoEnPeriodo('gastos_propios', g, 'monto')} style={styles.btnIcon}>✏️</button>
                        <button onClick={() => borrarItem('gastos_propios', g.id)} style={styles.btnIcon}>🗑️</button>
                      </div>
                    </div>
                  )
                })
              )}
              <p style={{ textAlign: 'right', marginTop: '6px', fontSize: '12px', fontWeight: 'bold' }}>
                Subtotal Propio: ${totalGPropCatriel.toLocaleString()}
              </p>
            </div>

            {/* TARJETAS CATRIEL */}
            <div style={styles.cardGroupTitleGreen}>💳 Tarjetas de Catriel</div>
            {tarjCatriel.length === 0 ? (
              <p style={styles.emptyText}>Sin tarjetas registradas</p>
            ) : (
              tarjCatriel.map(t => {
                const consumosEstaTarjeta = consumosActivosMes.filter(c => c.tarjeta_id === t.id)
                const totalResumen = consumosEstaTarjeta.reduce((acc, c) => acc + Number(c.monto_cuota), 0)
                return (
                  <div key={t.id} style={styles.cardItemGreen}>
                    <div style={styles.rowFlexTableHeader}>
                      <span>💳 <strong>{t.nombre}</strong></span>
                      <div>
                        <button onClick={() => editarItemPrompt('tarjetas', t.id, 'nombre', t.nombre)} style={styles.btnIcon}>✏️</button>
                        <button onClick={() => borrarItem('tarjetas', t.id)} style={styles.btnIcon}>🗑️</button>
                      </div>
                    </div>

                    <table style={styles.tableTarjeta}>
                      <thead>
                        <tr>
                          <th>Detalle</th>
                          <th style={{ textAlign: 'right' }}>Monto</th>
                          <th style={{ textAlign: 'center' }}>Cuota</th>
                          <th style={{ textAlign: 'center' }}>Quién</th>
                          <th style={{ textAlign: 'center' }}>Estado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {consumosEstaTarjeta.length === 0 ? (
                          <tr><td colSpan="5" style={{ textAlign: 'center', color: '#94a3b8' }}>Sin consumos este mes</td></tr>
                        ) : (
                          consumosEstaTarjeta.map(c => {
                            const pagado = estaPagadoIndividual('consumo', c.id)
                            return (
                              <tr key={c.id} style={{ opacity: pagado ? 0.6 : 1 }}>
                                <td>{c.descripcion}</td>
                                <td style={{ textAlign: 'right', fontWeight: 'bold' }}>${Number(c.monto_cuota).toLocaleString()}</td>
                                <td style={{ textAlign: 'center' }}>{c.cuotaCalculada}/{c.total_cuotas}</td>
                                <td style={{ textAlign: 'center' }}>{c.quien_paga}</td>
                                <td style={{ textAlign: 'center' }}>
                                  <button
                                    onClick={() => togglePagoIndividual('consumo', c.id)}
                                    style={{ ...styles.btnBadgeMini, backgroundColor: pagado ? '#22c55e' : '#f59e0b' }}
                                  >
                                    {pagado ? '✅' : '⏳'}
                                  </button>
                                  <button onClick={() => borrarItem('consumos_tarjetas', c.id)} style={styles.btnIcon}>🗑️</button>
                                </td>
                              </tr>
                            )
                          })
                        )}
                      </tbody>
                    </table>

                    <p style={{ fontSize: '11px', margin: '6px 0 0 0', color: '#16a34a', textAlign: 'left', fontWeight: 'bold' }}>
                      Total Resumen Mes: ${totalResumen.toLocaleString()}
                    </p>
                  </div>
                )
              })
            )}
          </div>

        </div>

        {/* PANELES INFERIORES */}
        <div style={styles.bottomSection}>
          
          {/* FORMULARIO DE CARGAR CONSUMO CON TARJETA */}
          <div style={{ ...styles.cardWhite, border: '2px solid #3b82f6' }}>
            <h4 style={{ color: '#1d4ed8', margin: '0 0 8px 0', fontSize: '13px' }}>💳 Cargar Nuevo Consumo con Tarjeta</h4>
            <form onSubmit={agregarConsumo}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.2fr 1fr 0.8fr 0.8fr 1.2fr', gap: '6px', alignItems: 'center' }}>
                
                <div>
                  <label style={styles.labelMini}>1. Titular Tarjeta:</label>
                  <select
                    value={nuevoConsumo.realiza}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, realiza: e.target.value, tarjetaId: '' })}
                    style={styles.selectFull}
                  >
                    <option value="Catriel">Catriel</option>
                    <option value="Lisandro">Lisandro</option>
                  </select>
                </div>

                <div>
                  <label style={styles.labelMini}>2. Tarjeta:</label>
                  <select
                    value={nuevoConsumo.tarjetaId}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, tarjetaId: e.target.value })}
                    style={styles.selectFull}
                  >
                    <option value="">-- Seleccionar --</option>
                    {tarjetasParaForm.map(t => (
                      <option key={t.id} value={t.id}>{t.nombre}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={styles.labelMini}>3. Descripción:</label>
                  <input
                    type="text"
                    placeholder="Ej. YPF / Supermercado"
                    value={nuevoConsumo.descripcion}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, descripcion: e.target.value })}
                    style={styles.inputFull}
                  />
                </div>

                <div>
                  <label style={styles.labelMini}>4. $ Monto Cuota:</label>
                  <input
                    type="number"
                    placeholder="$ Cuota"
                    value={nuevoConsumo.montoCuota}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, montoCuota: e.target.value })}
                    style={styles.inputFull}
                  />
                </div>

                <div>
                  <label style={styles.labelMini}>Cuota Inicial:</label>
                  <input
                    type="number"
                    value={nuevoConsumo.cuotaInicial}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, cuotaInicial: e.target.value })}
                    style={styles.inputFull}
                  />
                </div>

                <div>
                  <label style={styles.labelMini}>Total Cuotas:</label>
                  <input
                    type="number"
                    value={nuevoConsumo.totalCuotas}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, totalCuotas: e.target.value })}
                    style={styles.inputFull}
                  />
                </div>

                <div>
                  <label style={styles.labelMini}>5. ¿Quién paga?:</label>
                  <select
                    value={nuevoConsumo.quienPagaOption}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, quienPagaOption: e.target.value })}
                    style={styles.selectFull}
                  >
                    <option value="Catriel">Catriel</option>
                    <option value="Lisandro">Lisandro</option>
                    <option value="Compartido">Compartido</option>
                    <option value="Otro">Otro...</option>
                  </select>
                  {nuevoConsumo.quienPagaOption === 'Otro' && (
                    <input
                      type="text"
                      placeholder="Nombre familiar"
                      value={nuevoConsumo.quienPagaOtro}
                      onChange={e => setNuevoConsumo({ ...nuevoConsumo, quienPagaOtro: e.target.value })}
                      style={{ ...styles.inputFull, marginTop: '4px' }}
                    />
                  )}
                </div>

              </div>
              <button type="submit" style={{ ...styles.btnBlueFull, marginTop: '8px' }}>+ Cargar Consumo de Tarjeta</button>
            </form>
          </div>

          {/* FORMULARIOS DE INGRESOS, GASTOS PROPIOS Y CREACIÓN DE TARJETAS */}
          <div style={{ ...styles.grid3Col, marginTop: '12px' }}>
            
            <form onSubmit={agregarIngreso} style={styles.cardWhite}>
              <h4 style={styles.formTitle}>➕ Cargar Ingreso</h4>
              <select
                value={nuevoIngreso.persona}
                onChange={e => setNuevoIngreso({ ...nuevoIngreso, persona: e.target.value })}
                style={styles.selectFull}
              >
                <option value="Catriel">Para Catriel</option>
                <option value="Lisandro">Para Lisandro</option>
              </select>
              <input
                type="text"
                placeholder="Descripción"
                value={nuevoIngreso.descripcion}
                onChange={e => setNuevoIngreso({ ...nuevoIngreso, descripcion: e.target.value })}
                style={styles.inputFull}
              />
              <input
                type="number"
                placeholder="$ Monto"
                value={nuevoIngreso.monto}
                onChange={e => setNuevoIngreso({ ...nuevoIngreso, monto: e.target.value })}
                style={styles.inputFull}
              />
              <button type="submit" style={styles.btnBlueFull}>+ Guardar Ingreso</button>
            </form>

            <form onSubmit={agregarGastoPropio} style={styles.cardWhite}>
              <h4 style={styles.formTitle}>➕ Cargar Gasto Propio</h4>
              <select
                value={nuevoGastoPropio.persona}
                onChange={e => setNuevoGastoPropio({ ...nuevoGastoPropio, persona: e.target.value })}
                style={styles.selectFull}
              >
                <option value="Catriel">De Catriel</option>
                <option value="Lisandro">De Lisandro</option>
              </select>
              <input
                type="text"
                placeholder="Descripción (ej. Gimnasio)"
                value={nuevoGastoPropio.descripcion}
                onChange={e => setNuevoGastoPropio({ ...nuevoGastoPropio, descripcion: e.target.value })}
                style={styles.inputFull}
              />
              <input
                type="number"
                placeholder="$ Monto"
                value={nuevoGastoPropio.monto}
                onChange={e => setNuevoGastoPropio({ ...nuevoGastoPropio, monto: e.target.value })}
                style={styles.inputFull}
              />
              <button type="submit" style={styles.btnBlueFull}>+ Guardar Gasto</button>
            </form>

            <form onSubmit={agregarTarjeta} style={styles.cardWhite}>
              <h4 style={styles.formTitle}>💳 Crear Nueva Tarjeta</h4>
              <select
                value={nuevaTarjeta.persona}
                onChange={e => setNuevaTarjeta({ ...nuevaTarjeta, persona: e.target.value })}
                style={styles.selectFull}
              >
                <option value="Catriel">Para Catriel</option>
                <option value="Lisandro">Para Lisandro</option>
              </select>
              <input
                type="text"
                placeholder="Nombre (ej. NACION VISA)"
                value={nuevaTarjeta.nombre}
                onChange={e => setNuevaTarjeta({ ...nuevaTarjeta, nombre: e.target.value })}
                style={styles.inputFull}
              />
              <button type="submit" style={styles.btnBlueFull}>+ Crear Tarjeta</button>
            </form>

          </div>

        </div>
      </div>
    </div>
  )
}

const styles = {
  appWrapper: { backgroundColor: '#f1f5f9', minHeight: '100vh', display: 'flex', justifyContent: 'center', padding: '16px 10px' },
  appContainer: { maxWidth: '1280px', width: '100%', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', color: '#334155' },
  topHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#fff', padding: '12px 20px', borderRadius: '12px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', marginBottom: '14px' },
  title: { fontSize: '18px', margin: 0, color: '#0f172a' },
  subtitle: { fontSize: '12px', color: '#64748b', margin: '2px 0 0 0' },
  periodSelector: { backgroundColor: '#f8fafc', padding: '6px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px' },
  inputMonth: { border: 'none', background: 'transparent', marginLeft: '6px', fontWeight: 'bold' },
  mainGrid: { display: 'grid', gridTemplateColumns: '1fr 1.15fr 1fr', gap: '12px' },
  columnBlue: { backgroundColor: '#e0f2fe', borderRadius: '14px', padding: '12px', border: '1px solid #38bdf8' },
  headerBlue: { color: '#0369a1', marginBottom: '8px', fontSize: '14px' },
  subGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' },
  boxLightBlue: { backgroundColor: '#fff', padding: '8px', borderRadius: '8px', border: '1px solid #bae6fd' },
  cardItemBlue: { backgroundColor: '#fff', padding: '10px', borderRadius: '8px', marginTop: '8px', border: '1px solid #0284c7' },
  columnYellow: { backgroundColor: '#fef9c3', borderRadius: '14px', padding: '12px', border: '1px solid #fde047' },
  headerYellow: { color: '#a16207', marginBottom: '8px', fontSize: '14px' },
  tableYellowColumna: { width: '100%', borderCollapse: 'collapse', fontSize: '11px', backgroundColor: '#fff', borderRadius: '6px' },
  summaryYellowBox: { backgroundColor: '#fef08a', padding: '8px', borderRadius: '6px', marginTop: '8px', fontSize: '12px' },
  columnGreen: { backgroundColor: '#dcfce7', borderRadius: '14px', padding: '12px', border: '1px solid #4ade80' },
  headerGreen: { color: '#15803d', marginBottom: '8px', fontSize: '14px' },
  boxLightGreen: { backgroundColor: '#fff', padding: '8px', borderRadius: '8px', border: '1px solid #bbf7d0' },
  cardItemGreen: { backgroundColor: '#fff', padding: '10px', borderRadius: '8px', marginTop: '8px', border: '1px solid #16a34a' },
  boxTitle: { fontSize: '10px', fontWeight: 'bold', color: '#64748b' },
  totText: { fontSize: '12px', fontWeight: 'bold', margin: '2px 0 4px 0' },
  montoText: { fontSize: '15px', fontWeight: 'bold', margin: '2px 0' },
  inputMini: { width: '100%', padding: '2px 4px', fontSize: '10px', borderRadius: '4px', border: '1px solid #cbd5e1' },
  cardGroupTitle: { fontSize: '12px', fontWeight: 'bold', color: '#0369a1', marginTop: '12px' },
  cardGroupTitleGreen: { fontSize: '12px', fontWeight: 'bold', color: '#15803d', marginTop: '12px' },
  emptyText: { fontSize: '11px', color: '#94a3b8', fontStyle: 'italic', margin: '4px 0' },
  rowFlex: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  rowFlexTableHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#0284c7', color: '#fff', padding: '6px 8px', borderRadius: '4px 4px 0 0', fontSize: '12px' },
  rowFlexCargo: { display: 'flex', justifyContent: 'space-between', fontSize: '11px', padding: '3px 0' },
  btnIcon: { background: 'none', border: 'none', cursor: 'pointer', marginLeft: '2px', fontSize: '11px' },
  btnBadge: { border: 'none', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontSize: '10px', cursor: 'pointer', fontWeight: 'bold' },
  btnBadgeMini: { border: 'none', color: '#fff', padding: '1px 4px', borderRadius: '3px', fontSize: '9px', cursor: 'pointer', fontWeight: 'bold' },
  inputFlex: { padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', flex: 1 },
  btnOrange: { backgroundColor: '#d97706', color: '#fff', border: 'none', padding: '6px 10px', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '12px' },
  bottomSection: { marginTop: '14px' },
  grid2Col: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' },
  grid3Col: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' },
  cardWhite: { backgroundColor: '#fff', padding: '12px', borderRadius: '10px', border: '1px solid #e2e8f0' },
  boxCargoJustoBlue: { backgroundColor: '#f0f9ff', border: '1px solid #bae6fd', padding: '8px', borderRadius: '6px' },
  boxCargoJustoGreen: { backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', padding: '8px', borderRadius: '6px' },
  balanceNetoCard: { backgroundColor: '#fff', padding: '12px', borderRadius: '12px', border: '1.5px solid #0f172a' },
  balanceColBlue: { backgroundColor: '#f0f9ff', padding: '8px', borderRadius: '6px', width: '48%' },
  balanceColGreen: { backgroundColor: '#f0fdf4', padding: '8px', borderRadius: '6px', width: '48%' },
  statusBoxDeuda: { backgroundColor: '#fff', padding: '8px', borderRadius: '8px', border: '1px solid #e2e8f0', marginTop: '8px', textAlign: 'center' },
  selectStyle: { padding: '6px', borderRadius: '6px', border: '1px solid #cbd5e1', backgroundColor: '#fff', fontSize: '12px' },
  selectFull: { width: '100%', padding: '6px', borderRadius: '6px', border: '1px solid #cbd5e1', backgroundColor: '#fff', fontSize: '12px', marginTop: '2px' },
  inputFull: { width: '100%', padding: '6px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', marginTop: '2px', boxSizing: 'border-box' },
  btnBlueFull: { width: '100%', backgroundColor: '#2563eb', color: '#fff', border: 'none', padding: '6px', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '12px', marginTop: '6px' },
  formTitle: { fontSize: '12px', margin: '0 0 4px 0', color: '#1e293b' },
  itemDesglosado: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', marginTop: '4px', backgroundColor: '#f8fafc', padding: '4px 6px', borderRadius: '4px', border: '1px solid #e2e8f0' },
  labelMini: { fontSize: '10px', fontWeight: 'bold', color: '#475569', display: 'block' },
  infoRowLightBlue: { backgroundColor: '#e0f2fe', padding: '6px', borderRadius: '6px', display: 'flex', justifyContent: 'space-between', fontSize: '11px' },
  infoRowLightGreen: { backgroundColor: '#dcfce7', padding: '6px', borderRadius: '6px', display: 'flex', justifyContent: 'space-between', fontSize: '11px' },
  infoRowLightYellow: { backgroundColor: '#fef08a', padding: '6px', borderRadius: '6px', display: 'flex', justifyContent: 'space-between', fontSize: '11px', marginTop: '4px' },
  tableTarjeta: { width: '100%', borderCollapse: 'collapse', fontSize: '11px', marginTop: '4px', backgroundColor: '#fff' }
}import React, { useState, useEffect } from 'react'
import { supabase } from './supabaseClient'

export default function App() {
  const [periodo, setPeriodo] = useState('2026-10')
  const [cargando, setCargando] = useState(true)

  // ESTADOS DE DATOS
  const [ingresos, setIngresos] = useState([])
  const [ahorros, setAhorros] = useState({ Lisandro: 0, Catriel: 0 })
  const [gastosPropios, setGastosPropios] = useState([])
  const [gastosCompartidos, setGastosCompartidos] = useState([])
  const [tarjetas, setTarjetas] = useState([])
  const [consumosTarjetas, setConsumosTarjetas] = useState([])
  const [pagosEstado, setPagosEstado] = useState({})

  // FORMULARIOS
  const [nuevoGastoComp, setNuevoGastoComp] = useState({ concepto: '', monto: '' })
  const [nuevoIngreso, setNuevoIngreso] = useState({ persona: 'Catriel', descripcion: '', monto: '' })
  const [nuevoGastoPropio, setNuevoGastoPropio] = useState({ persona: 'Catriel', descripcion: '', monto: '' })
  const [nuevaTarjeta, setNuevaTarjeta] = useState({ persona: 'Catriel', nombre: '' })
  
  // CONSUMO TARJETA
  const [nuevoConsumo, setNuevoConsumo] = useState({
    realiza: 'Catriel',
    tarjetaId: '',
    descripcion: '',
    montoCuota: '',
    cuotaInicial: 1,
    totalCuotas: 1,
    quienPagaOption: 'Catriel',
    quienPagaOtro: ''
  })

  useEffect(() => {
    cargarTodo()
    const channel = supabase
      .channel('schema-db-changes')
      .on('postgres_changes', { event: '*', schema: 'public' }, () => cargarTodo())
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [periodo])

  const cargarTodo = async () => {
    setCargando(true)
    try {
      const { data: gComp } = await supabase.from('gastos_compartidos').select('*').order('id', { ascending: true })
      setGastosCompartidos(gComp || [])

      const { data: ing } = await supabase.from('ingresos').select('*').order('id', { ascending: true })
      setIngresos(ing || [])

      const { data: gProp } = await supabase.from('gastos_propios').select('*').order('id', { ascending: true })
      setGastosPropios(gProp || [])

      const { data: tarj } = await supabase.from('tarjetas').select('*').order('id', { ascending: true })
      setTarjetas(tarj || [])

      const { data: cons } = await supabase.from('consumos_tarjetas').select('*').order('id', { ascending: true })
      setConsumosTarjetas(cons || [])

      const { data: aho } = await supabase.from('ahorros').select('*')
      if (aho) {
        const lis = aho.find(a => a.persona === 'Lisandro')?.monto || 0
        const cat = aho.find(a => a.persona === 'Catriel')?.monto || 0
        setAhorros({ Lisandro: lis, Catriel: cat })
      }
    } catch (e) {
      console.error(e)
    } finally {
      setCargando(false)
    }
  }

  // CÁLCULO DINÁMICO DE CUOTAS
  const calcularCuotaMes = (consumo) => {
    if (!consumo.periodo) return { cuotaActual: consumo.cuota_actual || 1, activa: true }
    
    const [yearInicio, monthInicio] = consumo.periodo.split('-').map(Number)
    const [yearActual, monthActual] = periodo.split('-').map(Number)
    
    const diffMeses = (yearActual - yearInicio) * 12 + (monthActual - monthInicio)
    const cuotaCalculada = (consumo.cuota_actual || 1) + diffMeses

    const activa = cuotaCalculada >= 1 && cuotaCalculada <= consumo.total_cuotas
    return { cuotaActual: cuotaCalculada, activa }
  }

  // MANEJO DE ESTADO DE PAGO INDIVIDUAL
  const togglePagoIndividual = (tipo, id, persona = 'general') => {
    const key = `${tipo}_${id}_${persona}_${periodo}`
    setPagosEstado(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const estaPagadoIndividual = (tipo, id, persona = 'general') => {
    return !!pagosEstado[`${tipo}_${id}_${persona}_${periodo}`]
  }

  // ACCIONES SUPABASE CON CAPTURA DE ERRORES
  const agregarGastoComp = async (e) => {
    e.preventDefault()
    const montoNum = parseFloat(nuevoGastoComp.monto)
    if (!nuevoGastoComp.concepto.trim() || isNaN(montoNum)) return

    const payload = {
      concepto: nuevoGastoComp.concepto.trim(),
      monto: montoNum
    }

    const { error } = await supabase.from('gastos_compartidos').insert([payload])
    if (error) {
      alert('Error al guardar en Supabase (gastos_compartidos): ' + error.message)
      console.error(error)
      return
    }

    setNuevoGastoComp({ concepto: '', monto: '' })
    cargarTodo()
  }

  const borrarItem = async (tabla, id) => {
    const { error } = await supabase.from(tabla).delete().eq('id', id)
    if (error) {
      alert(`Error al eliminar de ${tabla}: ` + error.message)
    }
    cargarTodo()
  }

  const editarItemPrompt = async (tabla, id, campoActual, valorActual) => {
    const nuevoValor = prompt(`Editar ${campoActual}:`, valorActual)
    if (nuevoValor === null || nuevoValor === '') return
    const valorParsed = !isNaN(nuevoValor) ? parseFloat(nuevoValor) : nuevoValor

    const { error } = await supabase.from(tabla).update({ [campoActual]: valorParsed }).eq('id', id)
    if (error) {
      alert(`Error al editar en ${tabla}: ` + error.message)
    }
    cargarTodo()
  }

  const agregarIngreso = async (e) => {
    e.preventDefault()
    const montoNum = parseFloat(nuevoIngreso.monto)
    if (!nuevoIngreso.descripcion.trim() || isNaN(montoNum)) return

    const { error } = await supabase.from('ingresos').insert([{
      persona: nuevoIngreso.persona,
      descripcion: nuevoIngreso.descripcion.trim(),
      monto: montoNum,
      periodo
    }])

    if (error) {
      alert('Error al guardar ingreso: ' + error.message)
      return
    }

    setNuevoIngreso({ persona: nuevoIngreso.persona, descripcion: '', monto: '' })
    cargarTodo()
  }

  const agregarGastoPropio = async (e) => {
    e.preventDefault()
    const montoNum = parseFloat(nuevoGastoPropio.monto)
    if (!nuevoGastoPropio.descripcion.trim() || isNaN(montoNum)) return

    const { error } = await supabase.from('gastos_propios').insert([{
      persona: nuevoGastoPropio.persona,
      descripcion: nuevoGastoPropio.descripcion.trim(),
      monto: montoNum
    }])

    if (error) {
      alert('Error al guardar gasto propio: ' + error.message)
      return
    }

    setNuevoGastoPropio({ persona: nuevoGastoPropio.persona, descripcion: '', monto: '' })
    cargarTodo()
  }

  const agregarTarjeta = async (e) => {
    e.preventDefault()
    if (!nuevaTarjeta.nombre.trim()) return
    const { error } = await supabase.from('tarjetas').insert([{ persona: nuevaTarjeta.persona, nombre: nuevaTarjeta.nombre.trim() }])
    if (error) {
      alert('Error al crear tarjeta: ' + error.message)
      return
    }
    setNuevaTarjeta({ persona: nuevaTarjeta.persona, nombre: '' })
    cargarTodo()
  }

  const agregarConsumo = async (e) => {
    e.preventDefault()
    const montoNum = parseFloat(nuevoConsumo.montoCuota)
    if (!nuevoConsumo.tarjetaId || isNaN(montoNum)) return
    
    const quienPagaFinal = nuevoConsumo.quienPagaOption === 'Otro' 
      ? `Otro (${nuevoConsumo.quienPagaOtro.trim() || 'Familiar'})` 
      : nuevoConsumo.quienPagaOption

    const { error } = await supabase.from('consumos_tarjetas').insert([{
      tarjeta_id: parseInt(nuevoConsumo.tarjetaId),
      realiza: nuevoConsumo.realiza,
      descripcion: nuevoConsumo.descripcion.trim() || 'Gasto Tarjeta',
      monto_cuota: montoNum,
      cuota_actual: parseInt(nuevoConsumo.cuotaInicial) || 1,
      total_cuotas: parseInt(nuevoConsumo.totalCuotas) || 1,
      quien_paga: quienPagaFinal,
      periodo
    }])

    if (error) {
      alert('Error al guardar consumo de tarjeta: ' + error.message)
      return
    }

    setNuevoConsumo({ ...nuevoConsumo, descripcion: '', montoCuota: '' })
    cargarTodo()
  }

  const guardarAhorro = async (persona, monto) => {
    const { error } = await supabase.from('ahorros').upsert([{ persona, monto: parseFloat(monto) || 0 }], { onConflict: 'persona' })
    if (error) {
      alert('Error al guardar ahorro: ' + error.message)
    }
    cargarTodo()
  }

  // CONSUMOS ACTIVOS DEL MES
  const consumosActivosMes = consumosTarjetas.map(c => {
    const { cuotaActual, activa } = calcularCuotaMes(c)
    return { ...c, cuotaCalculada: cuotaActual, activa }
  }).filter(c => c.activa)

  // GASTOS COMPARTIDOS (Se mantienen fijos en todos los meses)
  const totalCompartidos = gastosCompartidos.reduce((acc, item) => acc + Number(item.monto), 0)
  const mitadCompartidos = totalCompartidos / 2

  // INGRESOS
  const ingLisandro = ingresos.filter(i => i.persona === 'Lisandro' && i.periodo === periodo)
  const ingCatriel = ingresos.filter(i => i.persona === 'Catriel' && i.periodo === periodo)
  const totalIngLisandro = ingLisandro.reduce((acc, i) => acc + Number(i.monto), 0)
  const totalIngCatriel = ingCatriel.reduce((acc, i) => acc + Number(i.monto), 0)

  // GASTOS PROPIOS FIJOS
  const gPropLisandro = gastosPropios.filter(g => g.persona === 'Lisandro')
  const gPropCatriel = gastosPropios.filter(g => g.persona === 'Catriel')
  const totalGPropLisandro = gPropLisandro.reduce((acc, g) => acc + Number(g.monto), 0)
  const totalGPropCatriel = gPropCatriel.reduce((acc, g) => acc + Number(g.monto), 0)

  // TARJETAS
  const tarjLisandro = tarjetas.filter(t => t.persona === 'Lisandro')
  const tarjCatriel = tarjetas.filter(t => t.persona === 'Catriel')
  const tarjetasParaForm = tarjetas.filter(t => t.persona === nuevoConsumo.realiza)

  // CONSUMOS DE TARJETAS PROPIOS
  const consumosLisandroPropio = consumosActivosMes.filter(c => {
    const perteneceALisandro = tarjLisandro.some(t => t.id === c.tarjeta_id)
    return perteneceALisandro && c.quien_paga === 'Lisandro'
  }).reduce((acc, c) => acc + Number(c.monto_cuota), 0)

  const consumosCatrielPropio = consumosActivosMes.filter(c => {
    const perteneceACatriel = tarjCatriel.some(t => t.id === c.tarjeta_id)
    return perteneceACatriel && c.quien_paga === 'Catriel'
  }).reduce((acc, c) => acc + Number(c.monto_cuota), 0)

  // CONSUMOS DE TARJETAS COMPARTIDOS
  const tarjCompLisandro = consumosActivosMes.filter(c => {
    const perteneceALisandro = tarjLisandro.some(t => t.id === c.tarjeta_id)
    return perteneceALisandro && c.quien_paga === 'Compartido'
  }).reduce((acc, c) => acc + Number(c.monto_cuota), 0)

  const tarjCompCatriel = consumosActivosMes.filter(c => {
    const perteneceACatriel = tarjCatriel.some(t => t.id === c.tarjeta_id)
    return perteneceACatriel && c.quien_paga === 'Compartido'
  }).reduce((acc, c) => acc + Number(c.monto_cuota), 0)

  const totalTarjComp = tarjCompLisandro + tarjCompCatriel
  const mitadTarjComp = totalTarjComp / 2

  // LIQUIDACIÓN DE TARJETAS COMPARTIDAS
  const diffTarjComp = tarjCompLisandro - tarjCompCatriel
  const debeMonto = Math.abs(diffTarjComp) / 2
  let quienDebeTexto = '¡Las tarjetas compartidas están 100% al día!'
  if (diffTarjComp > 0) {
    quienDebeTexto = `Catriel le debe $${debeMonto.toLocaleString()} a Lisandro`
  } else if (diffTarjComp < 0) {
    quienDebeTexto = `Lisandro le debe $${debeMonto.toLocaleString()} a Catriel`
  }

  // GASTOS TOTALES = Gastos Propios + 50% Gastos Compartidos Casa + Consumos Propios Tarjeta + 50% Consumos Compartidos Tarjeta
  const gastosTotalesLisandro = totalGPropLisandro + mitadCompartidos + consumosLisandroPropio + mitadTarjComp
  const gastosTotalesCatriel = totalGPropCatriel + mitadCompartidos + consumosCatrielPropio + mitadTarjComp

  // DISPONIBLE = Ingresos - Gastos Totales - Ahorro
  const dispLisandro = totalIngLisandro - gastosTotalesLisandro - ahorros.Lisandro
  const dispCatriel = totalIngCatriel - gastosTotalesCatriel - ahorros.Catriel

  const pagadoLiquidacionTarj = estaPagadoIndividual('liquidacion', 'tarjetas_comp')

  return (
    <div style={styles.appWrapper}>
      <div style={styles.appContainer}>
        
        {/* ENCABEZADO */}
        <div style={styles.topHeader}>
          <div>
            <h1 style={styles.title}>🏠 Dashboard Financiero del Hogar</h1>
            <p style={styles.subtitle}>Vista Dividida: Lisandro (Izq) | Compartido (Centro) | Catriel (Der)</p>
          </div>
          <div style={styles.periodSelector}>
            <span>📅 Período:</span>
            <input
              type="month"
              value={periodo}
              onChange={(e) => setPeriodo(e.target.value)}
              style={styles.inputMonth}
            />
          </div>
        </div>

        {/* ESTRUCTURA DE 3 COLUMNAS */}
        <div style={styles.mainGrid}>
          
          {/* COLUMNA LISANDRO */}
          <div style={styles.columnBlue}>
            <div style={styles.headerBlue}>
              <h2>👤 LISANDRO</h2>
            </div>
            
            <div style={styles.subGrid}>
              <div style={styles.boxLightBlue}>
                <span style={styles.boxTitle}>💵 INGRESOS</span>
                <p style={styles.totText}>Tot: ${totalIngLisandro.toLocaleString()}</p>
                {ingLisandro.map(i => (
                  <div key={i.id} style={styles.itemDesglosado}>
                    <span>{i.descripcion}: <strong>${Number(i.monto).toLocaleString()}</strong></span>
                    <div>
                      <button onClick={() => editarItemPrompt('ingresos', i.id, 'monto', i.monto)} style={styles.btnIcon}>✏️</button>
                      <button onClick={() => borrarItem('ingresos', i.id)} style={styles.btnIcon}>🗑️</button>
                    </div>
                  </div>
                ))}
              </div>
              <div style={styles.boxLightBlue}>
                <span style={styles.boxTitle}>🐷 AHORRO</span>
                <p style={{ ...styles.montoText, color: '#0284c7' }}>${ahorros.Lisandro.toLocaleString()}</p>
                <input
                  type="number"
                  placeholder="Editar $"
                  style={styles.inputMini}
                  onBlur={(e) => guardarAhorro('Lisandro', e.target.value)}
                />
              </div>
            </div>

            {/* GASTOS PROPIOS LISANDRO */}
            <div style={{ ...styles.boxLightBlue, marginTop: '8px' }}>
              <span style={styles.boxTitle}>GASTOS PROPIOS LISANDRO (Fijos)</span>
              {gPropLisandro.length === 0 ? (
                <p style={styles.emptyText}>Sin gastos propios</p>
              ) : (
                gPropLisandro.map(g => {
                  const pagado = estaPagadoIndividual('gpropio', g.id)
                  return (
                    <div key={g.id} style={styles.itemDesglosado}>
                      <span style={{ textDecoration: pagado ? 'line-through' : 'none', opacity: pagado ? 0.6 : 1 }}>
                        {g.descripcion}: <strong>${Number(g.monto).toLocaleString()}</strong>
                      </span>
                      <div>
                        <button
                          onClick={() => togglePagoIndividual('gpropio', g.id)}
                          style={{ ...styles.btnBadge, backgroundColor: pagado ? '#22c55e' : '#f59e0b' }}
                        >
                          {pagado ? '✅ Pagado' : '⏳ Pendiente'}
                        </button>
                        <button onClick={() => editarItemPrompt('gastos_propios', g.id, 'monto', g.monto)} style={styles.btnIcon}>✏️</button>
                        <button onClick={() => borrarItem('gastos_propios', g.id)} style={styles.btnIcon}>🗑️</button>
                      </div>
                    </div>
                  )
                })
              )}
              <p style={{ textAlign: 'right', marginTop: '6px', fontSize: '12px', fontWeight: 'bold' }}>
                Subtotal Propio: ${totalGPropLisandro.toLocaleString()}
              </p>
            </div>

            {/* TARJETAS LISANDRO */}
            <div style={styles.cardGroupTitle}>💳 Tarjetas de Lisandro</div>
            {tarjLisandro.length === 0 ? (
              <p style={styles.emptyText}>Sin tarjetas registradas</p>
            ) : (
              tarjLisandro.map(t => {
                const consumosEstaTarjeta = consumosActivosMes.filter(c => c.tarjeta_id === t.id)
                const totalResumen = consumosEstaTarjeta.reduce((acc, c) => acc + Number(c.monto_cuota), 0)
                return (
                  <div key={t.id} style={styles.cardItemBlue}>
                    <div style={styles.rowFlexTableHeader}>
                      <span>💳 <strong>{t.nombre}</strong></span>
                      <div>
                        <button onClick={() => editarItemPrompt('tarjetas', t.id, 'nombre', t.nombre)} style={styles.btnIcon}>✏️</button>
                        <button onClick={() => borrarItem('tarjetas', t.id)} style={styles.btnIcon}>🗑️</button>
                      </div>
                    </div>

                    <table style={styles.tableTarjeta}>
                      <thead>
                        <tr>
                          <th>Detalle</th>
                          <th style={{ textAlign: 'right' }}>Monto</th>
                          <th style={{ textAlign: 'center' }}>Cuota</th>
                          <th style={{ textAlign: 'center' }}>Quién</th>
                          <th style={{ textAlign: 'center' }}>Estado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {consumosEstaTarjeta.length === 0 ? (
                          <tr><td colSpan="5" style={{ textAlign: 'center', color: '#94a3b8' }}>Sin consumos este mes</td></tr>
                        ) : (
                          consumosEstaTarjeta.map(c => {
                            const pagado = estaPagadoIndividual('consumo', c.id)
                            return (
                              <tr key={c.id} style={{ opacity: pagado ? 0.6 : 1 }}>
                                <td>{c.descripcion}</td>
                                <td style={{ textAlign: 'right', fontWeight: 'bold' }}>${Number(c.monto_cuota).toLocaleString()}</td>
                                <td style={{ textAlign: 'center' }}>{c.cuotaCalculada}/{c.total_cuotas}</td>
                                <td style={{ textAlign: 'center' }}>{c.quien_paga}</td>
                                <td style={{ textAlign: 'center' }}>
                                  <button
                                    onClick={() => togglePagoIndividual('consumo', c.id)}
                                    style={{ ...styles.btnBadgeMini, backgroundColor: pagado ? '#22c55e' : '#f59e0b' }}
                                  >
                                    {pagado ? '✅' : '⏳'}
                                  </button>
                                  <button onClick={() => borrarItem('consumos_tarjetas', c.id)} style={styles.btnIcon}>🗑️</button>
                                </td>
                              </tr>
                            )
                          })
                        )}
                      </tbody>
                    </table>

                    <p style={{ fontSize: '11px', margin: '6px 0 0 0', color: '#0284c7', textAlign: 'left', fontWeight: 'bold' }}>
                      Total Resumen Mes: ${totalResumen.toLocaleString()}
                    </p>
                  </div>
                )
              })
            )}
          </div>

          {/* COLUMNA CENTRAL (COMPARTIDO) */}
          <div style={styles.columnYellow}>
            <div style={styles.headerYellow}>
              <h2>🤝 GASTOS COMPARTIDOS (50 / 50)</h2>
            </div>
            
            {/* TABLA DE GASTOS COMPARTIDOS */}
            <table style={styles.tableYellowColumna}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: '6px' }}>Descripción</th>
                  <th style={{ textAlign: 'right', padding: '6px' }}>Total</th>
                  <th style={{ textAlign: 'center', padding: '6px' }}>Lisandro (50%)</th>
                  <th style={{ textAlign: 'center', padding: '6px' }}>Catriel (50%)</th>
                  <th style={{ textAlign: 'center', padding: '6px' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {gastosCompartidos.map(g => {
                  const montoTotal = Number(g.monto)
                  const mitad = montoTotal / 2
                  const pagadoLisandro = estaPagadoIndividual('gcomp', g.id, 'Lisandro')
                  const pagadoCatriel = estaPagadoIndividual('gcomp', g.id, 'Catriel')

                  return (
                    <tr key={g.id} style={{ borderBottom: '1px dashed #fde047' }}>
                      <td style={{ fontWeight: 'bold', padding: '6px' }}>{g.concepto}</td>
                      <td style={{ textAlign: 'right', color: '#b45309', fontWeight: 'bold', padding: '6px' }}>
                        ${montoTotal.toLocaleString()}
                      </td>
                      
                      <td style={{ textAlign: 'center', padding: '6px' }}>
                        <span style={{ textDecoration: pagadoLisandro ? 'line-through' : 'none', opacity: pagadoLisandro ? 0.6 : 1, display: 'block', fontSize: '11px' }}>
                          ${mitad.toLocaleString()}
                        </span>
                        <button
                          onClick={() => togglePagoIndividual('gcomp', g.id, 'Lisandro')}
                          style={{ ...styles.btnBadgeMini, backgroundColor: pagadoLisandro ? '#22c55e' : '#f59e0b', marginTop: '2px' }}
                        >
                          {pagadoLisandro ? '✅ Pagado' : '⏳ Pendiente'}
                        </button>
                      </td>

                      <td style={{ textAlign: 'center', padding: '6px' }}>
                        <span style={{ textDecoration: pagadoCatriel ? 'line-through' : 'none', opacity: pagadoCatriel ? 0.6 : 1, display: 'block', fontSize: '11px' }}>
                          ${mitad.toLocaleString()}
                        </span>
                        <button
                          onClick={() => togglePagoIndividual('gcomp', g.id, 'Catriel')}
                          style={{ ...styles.btnBadgeMini, backgroundColor: pagadoCatriel ? '#22c55e' : '#f59e0b', marginTop: '2px' }}
                        >
                          {pagadoCatriel ? '✅ Pagado' : '⏳ Pendiente'}
                        </button>
                      </td>

                      <td style={{ textAlign: 'center', padding: '6px' }}>
                        <button onClick={() => editarItemPrompt('gastos_compartidos', g.id, 'monto', g.monto)} style={styles.btnIcon}>✏️</button>
                        <button onClick={() => borrarItem('gastos_compartidos', g.id)} style={styles.btnIcon}>🗑️</button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>

            <div style={styles.summaryYellowBox}>
              <div style={styles.rowFlex}>
                <span>Total Compartidos:</span>
                <strong>${totalCompartidos.toLocaleString()}</strong>
              </div>
              <div style={{ ...styles.rowFlex, color: '#b45309', marginTop: '2px' }}>
                <span>Corresponde a CADA UNO (50%):</span>
                <strong>${mitadCompartidos.toLocaleString()}</strong>
              </div>
            </div>

            <form onSubmit={agregarGastoComp} style={{ ...styles.rowFlex, gap: '4px', marginTop: '8px' }}>
              <input
                type="text"
                placeholder="Ej: Alquiler (Fijo)"
                value={nuevoGastoComp.concepto}
                onChange={e => setNuevoGastoComp({ ...nuevoGastoComp, concepto: e.target.value })}
                style={styles.inputFlex}
              />
              <input
                type="number"
                placeholder="$ Total"
                value={nuevoGastoComp.monto}
                onChange={e => setNuevoGastoComp({ ...nuevoGastoComp, monto: e.target.value })}
                style={{ ...styles.inputFlex, maxWidth: '80px' }}
              />
              <button type="submit" style={styles.btnOrange}>+</button>
            </form>

            {/* BALANCE NETO DEL MES */}
            <div style={{ ...styles.balanceNetoCard, marginTop: '16px' }}>
              <h3 style={{ textAlign: 'center', margin: '0 0 8px 0', fontSize: '14px', color: '#0f172a' }}>💰 BALANCE NETO DEL MES</h3>
              <div style={styles.rowFlex}>
                
                {/* LISANDRO */}
                <div style={styles.balanceColBlue}>
                  <h4 style={{ color: '#0284c7', margin: 0, fontSize: '12px' }}>LISANDRO</h4>
                  <p style={{ margin: '2px 0', fontSize: '11px' }}>Ingresos: <strong>${totalIngLisandro.toLocaleString()}</strong></p>
                  <p style={{ margin: '2px 0', fontSize: '11px' }}>Gastos Totales: <strong>${gastosTotalesLisandro.toLocaleString()}</strong></p>
                  <p style={{ margin: '2px 0', fontSize: '11px' }}>Ahorros: <strong>${ahorros.Lisandro.toLocaleString()}</strong></p>
                  <p style={{ margin: '4px 0 0 0', fontSize: '12px', borderTop: '1px dashed #38bdf8', paddingTop: '4px' }}>
                    DISPONIBLE: <strong style={{ color: dispLisandro < 0 ? '#ef4444' : '#22c55e' }}>${dispLisandro.toLocaleString()}</strong>
                  </p>
                </div>

                {/* CATRIEL */}
                <div style={styles.balanceColGreen}>
                  <h4 style={{ color: '#16a34a', margin: 0, fontSize: '12px' }}>CATRIEL</h4>
                  <p style={{ margin: '2px 0', fontSize: '11px' }}>Ingresos: <strong>${totalIngCatriel.toLocaleString()}</strong></p>
                  <p style={{ margin: '2px 0', fontSize: '11px' }}>Gastos Totales: <strong>${gastosTotalesCatriel.toLocaleString()}</strong></p>
                  <p style={{ margin: '2px 0', fontSize: '11px' }}>Ahorros: <strong>${ahorros.Catriel.toLocaleString()}</strong></p>
                  <p style={{ margin: '4px 0 0 0', fontSize: '12px', borderTop: '1px dashed #4ade80', paddingTop: '4px' }}>
                    DISPONIBLE: <strong style={{ color: dispCatriel < 0 ? '#ef4444' : '#22c55e' }}>${dispCatriel.toLocaleString()}</strong>
                  </p>
                </div>

              </div>
            </div>

            {/* GASTOS TARJETAS COMPARTIDOS */}
            <div style={{ marginTop: '16px', borderTop: '1px solid #fde047', paddingTop: '10px' }}>
              <h4 style={{ margin: '0 0 8px 0', fontSize: '13px', color: '#854d0e' }}>💳 Gastos Tarjetas Compartidos</h4>
              <div style={styles.infoRowLightBlue}>
                <span>En tarjetas de Lisandro:</span>
                <strong>${tarjCompLisandro.toLocaleString()}</strong>
              </div>
              <div style={{ ...styles.infoRowLightGreen, marginTop: '4px' }}>
                <span>En tarjetas de Catriel:</span>
                <strong>${tarjCompCatriel.toLocaleString()}</strong>
              </div>
              <div style={styles.infoRowLightYellow}>
                <span>Corresponde pagar a CADA UNO (50%):</span>
                <strong>${mitadTarjComp.toLocaleString()}</strong>
              </div>

              {/* LIQUIDACIÓN DE DEUDA ENTRE AMBOS */}
              <div style={styles.statusBoxDeuda}>
                <p style={{ margin: '0 0 4px 0', fontSize: '12px', fontWeight: 'bold', color: '#0f172a' }}>
                  ⚖️ LIQUIDACIÓN DE TARJETAS COMPARTIDAS
                </p>
                <p style={{ margin: '0 0 6px 0', fontSize: '12px', color: diffTarjComp === 0 ? '#16a34a' : '#d97706', fontWeight: 'bold' }}>
                  {quienDebeTexto}
                </p>
                {diffTarjComp !== 0 && (
                  <button
                    onClick={() => togglePagoIndividual('liquidacion', 'tarjetas_comp')}
                    style={{ ...styles.btnBadge, backgroundColor: pagadoLiquidacionTarj ? '#22c55e' : '#f59e0b', fontSize: '11px', padding: '4px 8px' }}
                  >
                    {pagadoLiquidacionTarj ? '✅ Liquidación Pagada' : '⏳ Marca como Pagado'}
                  </button>
                )}
              </div>
            </div>

            {/* PLATA REAL A SEPARAR DEL BOLSILLO POR TARJETA */}
            <div style={{ marginTop: '16px', borderTop: '1px solid #fde047', paddingTop: '10px' }}>
              <h4 style={{ margin: '0 0 8px 0', fontSize: '14px', color: '#0f172a', fontWeight: 'bold' }}>
                🏦 Plata Real a Separar del Bolsillo por Tarjeta
              </h4>
              <div style={styles.grid2Col}>
                
                {/* LISANDRO */}
                <div style={styles.boxCargoJustoBlue}>
                  <h5 style={{ margin: '0 0 6px 0', fontSize: '12px', color: '#0369a1', borderBottom: '1px solid #bae6fd', paddingBottom: '4px' }}>
                    TARJETAS DE LISANDRO
                  </h5>
                  {tarjLisandro.length === 0 ? (
                    <p style={styles.emptyText}>Sin tarjetas</p>
                  ) : (
                    tarjLisandro.map((t, idx) => {
                      const consumosTarjeta = consumosActivosMes.filter(c => c.tarjeta_id === t.id)
                      const totalResumen = consumosTarjeta.reduce((acc, c) => acc + Number(c.monto_cuota), 0)
                      
                      const totalOtros = consumosTarjeta
                        .filter(c => c.quien_paga.startsWith('Otro'))
                        .reduce((acc, c) => acc + Number(c.monto_cuota), 0)

                      const netoRecibeLisandro = (diffTarjComp > 0 && idx === 0) ? debeMonto : 0
                      const delBolsilloLisandro = Math.max(0, totalResumen - netoRecibeLisandro - totalOtros)

                      return (
                        <div key={t.id} style={{ marginBottom: '8px', borderBottom: '1px dashed #bae6fd', paddingBottom: '4px' }}>
                          <div style={styles.rowFlexCargo}>
                            <span style={{ fontWeight: 'bold' }}>{t.nombre}:</span>
                            <strong>${totalResumen.toLocaleString()} (Total Banco)</strong>
                          </div>
                          <div style={{ fontSize: '11px', color: '#0284c7', marginTop: '2px', fontWeight: 'bold' }}>
                            👉 Lisandro pone del bolsillo: ${delBolsilloLisandro.toLocaleString()}
                          </div>
                          {netoRecibeLisandro > 0 && (
                            <div style={{ fontSize: '10px', color: '#475569' }}>
                              (Catriel le transfiere en mano: ${netoRecibeLisandro.toLocaleString()})
                            </div>
                          )}
                          {consumosTarjeta.filter(c => c.quien_paga.startsWith('Otro')).map(o => (
                            <div key={o.id} style={{ fontSize: '10px', color: '#d97706', marginTop: '1px', fontWeight: 'bold' }}>
                              👤 {o.quien_paga.replace('Otro (', '').replace(')', '').toUpperCase()} te debe: ${Number(o.monto_cuota).toLocaleString()}
                            </div>
                          ))}
                        </div>
                      )
                    })
                  )}
                </div>

                {/* CATRIEL */}
                <div style={styles.boxCargoJustoGreen}>
                  <h5 style={{ margin: '0 0 6px 0', fontSize: '12px', color: '#15803d', borderBottom: '1px solid #bbf7d0', paddingBottom: '4px' }}>
                    TARJETAS DE CATRIEL
                  </h5>
                  {tarjCatriel.length === 0 ? (
                    <p style={styles.emptyText}>Sin tarjetas</p>
                  ) : (
                    tarjCatriel.map((t, idx) => {
                      const consumosTarjeta = consumosActivosMes.filter(c => c.tarjeta_id === t.id)
                      const totalResumen = consumosTarjeta.reduce((acc, c) => acc + Number(c.monto_cuota), 0)

                      const totalOtros = consumosTarjeta
                        .filter(c => c.quien_paga.startsWith('Otro'))
                        .reduce((acc, c) => acc + Number(c.monto_cuota), 0)

                      const netoRecibeCatriel = (diffTarjComp < 0 && idx === 0) ? debeMonto : 0
                      const delBolsilloCatriel = Math.max(0, totalResumen - netoRecibeCatriel - totalOtros)

                      return (
                        <div key={t.id} style={{ marginBottom: '8px', borderBottom: '1px dashed #bbf7d0', paddingBottom: '4px' }}>
                          <div style={styles.rowFlexCargo}>
                            <span style={{ fontWeight: 'bold' }}>{t.nombre}:</span>
                            <strong>${totalResumen.toLocaleString()} (Total Banco)</strong>
                          </div>
                          <div style={{ fontSize: '11px', color: '#16a34a', marginTop: '2px', fontWeight: 'bold' }}>
                            👉 Catriel pone del bolsillo: ${delBolsilloCatriel.toLocaleString()}
                          </div>
                          {netoRecibeCatriel > 0 && (
                            <div style={{ fontSize: '10px', color: '#475569' }}>
                              (Lisandro le transfiere en mano: ${netoRecibeCatriel.toLocaleString()})
                            </div>
                          )}
                          {consumosTarjeta.filter(c => c.quien_paga.startsWith('Otro')).map(o => (
                            <div key={o.id} style={{ fontSize: '10px', color: '#d97706', marginTop: '1px', fontWeight: 'bold' }}>
                              👤 {o.quien_paga.replace('Otro (', '').replace(')', '').toUpperCase()} te debe: ${Number(o.monto_cuota).toLocaleString()}
                            </div>
                          ))}
                        </div>
                      )
                    })
                  )}
                </div>

              </div>
            </div>

          </div>

          {/* COLUMNA CATRIEL */}
          <div style={styles.columnGreen}>
            <div style={styles.headerGreen}>
              <h2>👤 CATRIEL</h2>
            </div>
            
            <div style={styles.subGrid}>
              <div style={styles.boxLightGreen}>
                <span style={styles.boxTitle}>💵 INGRESOS</span>
                <p style={styles.totText}>Tot: ${totalIngCatriel.toLocaleString()}</p>
                {ingCatriel.map(i => (
                  <div key={i.id} style={styles.itemDesglosado}>
                    <span>{i.descripcion}: <strong>${Number(i.monto).toLocaleString()}</strong></span>
                    <div>
                      <button onClick={() => editarItemPrompt('ingresos', i.id, 'monto', i.monto)} style={styles.btnIcon}>✏️</button>
                      <button onClick={() => borrarItem('ingresos', i.id)} style={styles.btnIcon}>🗑️</button>
                    </div>
                  </div>
                ))}
              </div>
              <div style={styles.boxLightGreen}>
                <span style={styles.boxTitle}>🐷 AHORRO</span>
                <p style={{ ...styles.montoText, color: '#16a34a' }}>${ahorros.Catriel.toLocaleString()}</p>
                <input
                  type="number"
                  placeholder="Editar $"
                  style={styles.inputMini}
                  onBlur={(e) => guardarAhorro('Catriel', e.target.value)}
                />
              </div>
            </div>

            {/* GASTOS PROPIOS CATRIEL */}
            <div style={{ ...styles.boxLightGreen, marginTop: '8px' }}>
              <span style={styles.boxTitle}>GASTOS PROPIOS CATRIEL (Fijos)</span>
              {gPropCatriel.length === 0 ? (
                <p style={styles.emptyText}>Sin gastos propios</p>
              ) : (
                gPropCatriel.map(g => {
                  const pagado = estaPagadoIndividual('gpropio', g.id)
                  return (
                    <div key={g.id} style={styles.itemDesglosado}>
                      <span style={{ textDecoration: pagado ? 'line-through' : 'none', opacity: pagado ? 0.6 : 1 }}>
                        {g.descripcion}: <strong>${Number(g.monto).toLocaleString()}</strong>
                      </span>
                      <div>
                        <button
                          onClick={() => togglePagoIndividual('gpropio', g.id)}
                          style={{ ...styles.btnBadge, backgroundColor: pagado ? '#22c55e' : '#f59e0b' }}
                        >
                          {pagado ? '✅ Pagado' : '⏳ Pendiente'}
                        </button>
                        <button onClick={() => editarItemPrompt('gastos_propios', g.id, 'monto', g.monto)} style={styles.btnIcon}>✏️</button>
                        <button onClick={() => borrarItem('gastos_propios', g.id)} style={styles.btnIcon}>🗑️</button>
                      </div>
                    </div>
                  )
                })
              )}
              <p style={{ textAlign: 'right', marginTop: '6px', fontSize: '12px', fontWeight: 'bold' }}>
                Subtotal Propio: ${totalGPropCatriel.toLocaleString()}
              </p>
            </div>

            {/* TARJETAS CATRIEL */}
            <div style={styles.cardGroupTitleGreen}>💳 Tarjetas de Catriel</div>
            {tarjCatriel.length === 0 ? (
              <p style={styles.emptyText}>Sin tarjetas registradas</p>
            ) : (
              tarjCatriel.map(t => {
                const consumosEstaTarjeta = consumosActivosMes.filter(c => c.tarjeta_id === t.id)
                const totalResumen = consumosEstaTarjeta.reduce((acc, c) => acc + Number(c.monto_cuota), 0)
                return (
                  <div key={t.id} style={styles.cardItemGreen}>
                    <div style={styles.rowFlexTableHeader}>
                      <span>💳 <strong>{t.nombre}</strong></span>
                      <div>
                        <button onClick={() => editarItemPrompt('tarjetas', t.id, 'nombre', t.nombre)} style={styles.btnIcon}>✏️</button>
                        <button onClick={() => borrarItem('tarjetas', t.id)} style={styles.btnIcon}>🗑️</button>
                      </div>
                    </div>

                    <table style={styles.tableTarjeta}>
                      <thead>
                        <tr>
                          <th>Detalle</th>
                          <th style={{ textAlign: 'right' }}>Monto</th>
                          <th style={{ textAlign: 'center' }}>Cuota</th>
                          <th style={{ textAlign: 'center' }}>Quién</th>
                          <th style={{ textAlign: 'center' }}>Estado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {consumosEstaTarjeta.length === 0 ? (
                          <tr><td colSpan="5" style={{ textAlign: 'center', color: '#94a3b8' }}>Sin consumos este mes</td></tr>
                        ) : (
                          consumosEstaTarjeta.map(c => {
                            const pagado = estaPagadoIndividual('consumo', c.id)
                            return (
                              <tr key={c.id} style={{ opacity: pagado ? 0.6 : 1 }}>
                                <td>{c.descripcion}</td>
                                <td style={{ textAlign: 'right', fontWeight: 'bold' }}>${Number(c.monto_cuota).toLocaleString()}</td>
                                <td style={{ textAlign: 'center' }}>{c.cuotaCalculada}/{c.total_cuotas}</td>
                                <td style={{ textAlign: 'center' }}>{c.quien_paga}</td>
                                <td style={{ textAlign: 'center' }}>
                                  <button
                                    onClick={() => togglePagoIndividual('consumo', c.id)}
                                    style={{ ...styles.btnBadgeMini, backgroundColor: pagado ? '#22c55e' : '#f59e0b' }}
                                  >
                                    {pagado ? '✅' : '⏳'}
                                  </button>
                                  <button onClick={() => borrarItem('consumos_tarjetas', c.id)} style={styles.btnIcon}>🗑️</button>
                                </td>
                              </tr>
                            )
                          })
                        )}
                      </tbody>
                    </table>

                    <p style={{ fontSize: '11px', margin: '6px 0 0 0', color: '#16a34a', textAlign: 'left', fontWeight: 'bold' }}>
                      Total Resumen Mes: ${totalResumen.toLocaleString()}
                    </p>
                  </div>
                )
              })
            )}
          </div>

        </div>

        {/* PANELES INFERIORES */}
        <div style={styles.bottomSection}>
          
          {/* FORMULARIO DE CARGAR CONSUMO CON TARJETA */}
          <div style={{ ...styles.cardWhite, border: '2px solid #3b82f6' }}>
            <h4 style={{ color: '#1d4ed8', margin: '0 0 8px 0', fontSize: '13px' }}>💳 Cargar Nuevo Consumo con Tarjeta</h4>
            <form onSubmit={agregarConsumo}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.2fr 1fr 0.8fr 0.8fr 1.2fr', gap: '6px', alignItems: 'center' }}>
                
                <div>
                  <label style={styles.labelMini}>1. Titular Tarjeta:</label>
                  <select
                    value={nuevoConsumo.realiza}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, realiza: e.target.value, tarjetaId: '' })}
                    style={styles.selectFull}
                  >
                    <option value="Catriel">Catriel</option>
                    <option value="Lisandro">Lisandro</option>
                  </select>
                </div>

                <div>
                  <label style={styles.labelMini}>2. Tarjeta:</label>
                  <select
                    value={nuevoConsumo.tarjetaId}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, tarjetaId: e.target.value })}
                    style={styles.selectFull}
                  >
                    <option value="">-- Seleccionar --</option>
                    {tarjetasParaForm.map(t => (
                      <option key={t.id} value={t.id}>{t.nombre}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={styles.labelMini}>3. Descripción:</label>
                  <input
                    type="text"
                    placeholder="Ej. YPF / Supermercado"
                    value={nuevoConsumo.descripcion}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, descripcion: e.target.value })}
                    style={styles.inputFull}
                  />
                </div>

                <div>
                  <label style={styles.labelMini}>4. $ Monto Cuota:</label>
                  <input
                    type="number"
                    placeholder="$ Cuota"
                    value={nuevoConsumo.montoCuota}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, montoCuota: e.target.value })}
                    style={styles.inputFull}
                  />
                </div>

                <div>
                  <label style={styles.labelMini}>Cuota Inicial:</label>
                  <input
                    type="number"
                    value={nuevoConsumo.cuotaInicial}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, cuotaInicial: e.target.value })}
                    style={styles.inputFull}
                  />
                </div>

                <div>
                  <label style={styles.labelMini}>Total Cuotas:</label>
                  <input
                    type="number"
                    value={nuevoConsumo.totalCuotas}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, totalCuotas: e.target.value })}
                    style={styles.inputFull}
                  />
                </div>

                <div>
                  <label style={styles.labelMini}>5. ¿Quién paga?:</label>
                  <select
                    value={nuevoConsumo.quienPagaOption}
                    onChange={e => setNuevoConsumo({ ...nuevoConsumo, quienPagaOption: e.target.value })}
                    style={styles.selectFull}
                  >
                    <option value="Catriel">Catriel</option>
                    <option value="Lisandro">Lisandro</option>
                    <option value="Compartido">Compartido</option>
                    <option value="Otro">Otro...</option>
                  </select>
                  {nuevoConsumo.quienPagaOption === 'Otro' && (
                    <input
                      type="text"
                      placeholder="Nombre familiar"
                      value={nuevoConsumo.quienPagaOtro}
                      onChange={e => setNuevoConsumo({ ...nuevoConsumo, quienPagaOtro: e.target.value })}
                      style={{ ...styles.inputFull, marginTop: '4px' }}
                    />
                  )}
                </div>

              </div>
              <button type="submit" style={{ ...styles.btnBlueFull, marginTop: '8px' }}>+ Cargar Consumo de Tarjeta</button>
            </form>
          </div>

          {/* FORMULARIOS DE INGRESOS, GASTOS PROPIOS Y CREACIÓN DE TARJETAS */}
          <div style={{ ...styles.grid3Col, marginTop: '12px' }}>
            
            <form onSubmit={agregarIngreso} style={styles.cardWhite}>
              <h4 style={styles.formTitle}>➕ Cargar Ingreso</h4>
              <select
                value={nuevoIngreso.persona}
                onChange={e => setNuevoIngreso({ ...nuevoIngreso, persona: e.target.value })}
                style={styles.selectFull}
              >
                <option value="Catriel">Para Catriel</option>
                <option value="Lisandro">Para Lisandro</option>
              </select>
              <input
                type="text"
                placeholder="Descripción"
                value={nuevoIngreso.descripcion}
                onChange={e => setNuevoIngreso({ ...nuevoIngreso, descripcion: e.target.value })}
                style={styles.inputFull}
              />
              <input
                type="number"
                placeholder="$ Monto"
                value={nuevoIngreso.monto}
                onChange={e => setNuevoIngreso({ ...nuevoIngreso, monto: e.target.value })}
                style={styles.inputFull}
              />
              <button type="submit" style={styles.btnBlueFull}>+ Guardar Ingreso</button>
            </form>

            <form onSubmit={agregarGastoPropio} style={styles.cardWhite}>
              <h4 style={styles.formTitle}>➕ Cargar Gasto Propio (Fijo)</h4>
              <select
                value={nuevoGastoPropio.persona}
                onChange={e => setNuevoGastoPropio({ ...nuevoGastoPropio, persona: e.target.value })}
                style={styles.selectFull}
              >
                <option value="Catriel">De Catriel</option>
                <option value="Lisandro">De Lisandro</option>
              </select>
              <input
                type="text"
                placeholder="Descripción (ej. Gimnasio)"
                value={nuevoGastoPropio.descripcion}
                onChange={e => setNuevoGastoPropio({ ...nuevoGastoPropio, descripcion: e.target.value })}
                style={styles.inputFull}
              />
              <input
                type="number"
                placeholder="$ Monto"
                value={nuevoGastoPropio.monto}
                onChange={e => setNuevoGastoPropio({ ...nuevoGastoPropio, monto: e.target.value })}
                style={styles.inputFull}
              />
              <button type="submit" style={styles.btnBlueFull}>+ Guardar Gasto Fijo</button>
            </form>

            <form onSubmit={agregarTarjeta} style={styles.cardWhite}>
              <h4 style={styles.formTitle}>💳 Crear Nueva Tarjeta</h4>
              <select
                value={nuevaTarjeta.persona}
                onChange={e => setNuevaTarjeta({ ...nuevaTarjeta, persona: e.target.value })}
                style={styles.selectFull}
              >
                <option value="Catriel">Para Catriel</option>
                <option value="Lisandro">Para Lisandro</option>
              </select>
              <input
                type="text"
                placeholder="Nombre (ej. NACION VISA)"
                value={nuevaTarjeta.nombre}
                onChange={e => setNuevaTarjeta({ ...nuevaTarjeta, nombre: e.target.value })}
                style={styles.inputFull}
              />
              <button type="submit" style={styles.btnBlueFull}>+ Crear Tarjeta</button>
            </form>

          </div>

        </div>
      </div>
    </div>
  )
}

const styles = {
  appWrapper: { backgroundColor: '#f1f5f9', minHeight: '100vh', display: 'flex', justifyContent: 'center', padding: '16px 10px' },
  appContainer: { maxWidth: '1280px', width: '100%', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', color: '#334155' },
  topHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#fff', padding: '12px 20px', borderRadius: '12px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', marginBottom: '14px' },
  title: { fontSize: '18px', margin: 0, color: '#0f172a' },
  subtitle: { fontSize: '12px', color: '#64748b', margin: '2px 0 0 0' },
  periodSelector: { backgroundColor: '#f8fafc', padding: '6px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '13px' },
  inputMonth: { border: 'none', background: 'transparent', marginLeft: '6px', fontWeight: 'bold' },
  mainGrid: { display: 'grid', gridTemplateColumns: '1fr 1.15fr 1fr', gap: '12px' },
  columnBlue: { backgroundColor: '#e0f2fe', borderRadius: '14px', padding: '12px', border: '1px solid #38bdf8' },
  headerBlue: { color: '#0369a1', marginBottom: '8px', fontSize: '14px' },
  subGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' },
  boxLightBlue: { backgroundColor: '#fff', padding: '8px', borderRadius: '8px', border: '1px solid #bae6fd' },
  cardItemBlue: { backgroundColor: '#fff', padding: '10px', borderRadius: '8px', marginTop: '8px', border: '1px solid #0284c7' },
  columnYellow: { backgroundColor: '#fef9c3', borderRadius: '14px', padding: '12px', border: '1px solid #fde047' },
  headerYellow: { color: '#a16207', marginBottom: '8px', fontSize: '14px' },
  tableYellowColumna: { width: '100%', borderCollapse: 'collapse', fontSize: '11px', backgroundColor: '#fff', borderRadius: '6px' },
  summaryYellowBox: { backgroundColor: '#fef08a', padding: '8px', borderRadius: '6px', marginTop: '8px', fontSize: '12px' },
  columnGreen: { backgroundColor: '#dcfce7', borderRadius: '14px', padding: '12px', border: '1px solid #4ade80' },
  headerGreen: { color: '#15803d', marginBottom: '8px', fontSize: '14px' },
  boxLightGreen: { backgroundColor: '#fff', padding: '8px', borderRadius: '8px', border: '1px solid #bbf7d0' },
  cardItemGreen: { backgroundColor: '#fff', padding: '10px', borderRadius: '8px', marginTop: '8px', border: '1px solid #16a34a' },
  boxTitle: { fontSize: '10px', fontWeight: 'bold', color: '#64748b' },
  totText: { fontSize: '12px', fontWeight: 'bold', margin: '2px 0 4px 0' },
  montoText: { fontSize: '15px', fontWeight: 'bold', margin: '2px 0' },
  inputMini: { width: '100%', padding: '2px 4px', fontSize: '10px', borderRadius: '4px', border: '1px solid #cbd5e1' },
  cardGroupTitle: { fontSize: '12px', fontWeight: 'bold', color: '#0369a1', marginTop: '12px' },
  cardGroupTitleGreen: { fontSize: '12px', fontWeight: 'bold', color: '#15803d', marginTop: '12px' },
  emptyText: { fontSize: '11px', color: '#94a3b8', fontStyle: 'italic', margin: '4px 0' },
  rowFlex: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  rowFlexTableHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#0284c7', color: '#fff', padding: '6px 8px', borderRadius: '4px 4px 0 0', fontSize: '12px' },
  rowFlexCargo: { display: 'flex', justifyContent: 'space-between', fontSize: '11px', padding: '3px 0' },
  btnIcon: { background: 'none', border: 'none', cursor: 'pointer', marginLeft: '2px', fontSize: '11px' },
  btnBadge: { border: 'none', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontSize: '10px', cursor: 'pointer', fontWeight: 'bold' },
  btnBadgeMini: { border: 'none', color: '#fff', padding: '1px 4px', borderRadius: '3px', fontSize: '9px', cursor: 'pointer', fontWeight: 'bold' },
  inputFlex: { padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', flex: 1 },
  btnOrange: { backgroundColor: '#d97706', color: '#fff', border: 'none', padding: '6px 10px', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '12px' },
  bottomSection: { marginTop: '14px' },
  grid2Col: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' },
  grid3Col: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' },
  cardWhite: { backgroundColor: '#fff', padding: '12px', borderRadius: '10px', border: '1px solid #e2e8f0' },
  boxCargoJustoBlue: { backgroundColor: '#f0f9ff', border: '1px solid #bae6fd', padding: '8px', borderRadius: '6px' },
  boxCargoJustoGreen: { backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', padding: '8px', borderRadius: '6px' },
  balanceNetoCard: { backgroundColor: '#fff', padding: '12px', borderRadius: '12px', border: '1.5px solid #0f172a' },
  balanceColBlue: { backgroundColor: '#f0f9ff', padding: '8px', borderRadius: '6px', width: '48%' },
  balanceColGreen: { backgroundColor: '#f0fdf4', padding: '8px', borderRadius: '6px', width: '48%' },
  statusBoxDeuda: { backgroundColor: '#fff', padding: '8px', borderRadius: '8px', border: '1px solid #e2e8f0', marginTop: '8px', textAlign: 'center' },
  selectStyle: { padding: '6px', borderRadius: '6px', border: '1px solid #cbd5e1', backgroundColor: '#fff', fontSize: '12px' },
  selectFull: { width: '100%', padding: '6px', borderRadius: '6px', border: '1px solid #cbd5e1', backgroundColor: '#fff', fontSize: '12px', marginTop: '2px' },
  inputFull: { width: '100%', padding: '6px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', marginTop: '2px', boxSizing: 'border-box' },
  btnBlueFull: { width: '100%', backgroundColor: '#2563eb', color: '#fff', border: 'none', padding: '6px', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '12px', marginTop: '6px' },
  formTitle: { fontSize: '12px', margin: '0 0 4px 0', color: '#1e293b' },
  itemDesglosado: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', marginTop: '4px', backgroundColor: '#f8fafc', padding: '4px 6px', borderRadius: '4px', border: '1px solid #e2e8f0' },
  labelMini: { fontSize: '10px', fontWeight: 'bold', color: '#475569', display: 'block' },
  infoRowLightBlue: { backgroundColor: '#e0f2fe', padding: '6px', borderRadius: '6px', display: 'flex', justifyContent: 'space-between', fontSize: '11px' },
  infoRowLightGreen: { backgroundColor: '#dcfce7', padding: '6px', borderRadius: '6px', display: 'flex', justifyContent: 'space-between', fontSize: '11px' },
  infoRowLightYellow: { backgroundColor: '#fef08a', padding: '6px', borderRadius: '6px', display: 'flex', justifyContent: 'space-between', fontSize: '11px', marginTop: '4px' },
  tableTarjeta: { width: '100%', borderCollapse: 'collapse', fontSize: '11px', marginTop: '4px', backgroundColor: '#fff' }
}
